import { request, sql } from '../../db/pool.js';

const UNREAD_CAP = 100;

const FOLDER_FILTERS = {
  inbox: `cm.status = 'active' AND cm.archivedAt IS NULL`,
  archived: `cm.status = 'active' AND cm.archivedAt IS NOT NULL`,
  requests: `cm.status = 'request'`,
};

// Một dòng = một hội thoại nhìn từ phía @me: cài đặt của tôi, tin cuối tôi được thấy, số tin chưa đọc
const conversationSelect = (whereClause, { top = false } = {}) => `
  SELECT ${top ? 'TOP (@limit)' : ''}
    c.id, c.type, c.name, c.avatarUrl, c.creatorId, c.personalKey, c.createdAt, c.lastMessageAt,
    COALESCE(c.lastMessageAt, c.createdAt) AS activityAt,
    cm.role AS myRole, cm.status AS myStatus, cm.mutedUntil, cm.archivedAt,
    cm.lastReadMessageId AS myLastReadMessageId, cm.clearedBeforeMessageId,
    lm.id AS lm_id, lm.senderId AS lm_senderId, lmu.fullName AS lm_senderName, lm.type AS lm_type,
    LEFT(lm.content, 300) AS lm_content, lm.systemPayload AS lm_systemPayload,
    lm.createdAt AS lm_createdAt, lm.editedAt AS lm_editedAt, lm.deletedAt AS lm_deletedAt,
    (SELECT COUNT(*) FROM (
       SELECT TOP (${UNREAD_CAP}) 1 AS x FROM Message um
       WHERE um.conversationId = c.id
         AND um.id > cm.lastReadMessageId AND um.id > cm.clearedBeforeMessageId
         AND um.senderId <> @me AND um.deletedAt IS NULL
     ) unread) AS unreadCount
  FROM ConversationMember cm
  JOIN Conversation c ON c.id = cm.conversationId
  OUTER APPLY (
    SELECT TOP 1 m.id, m.senderId, m.type, m.content, m.systemPayload, m.createdAt, m.editedAt, m.deletedAt
    FROM Message m
    WHERE m.conversationId = c.id AND m.id > cm.clearedBeforeMessageId
      AND NOT EXISTS (SELECT 1 FROM MessageHidden h WHERE h.userId = @me AND h.messageId = m.id)
    ORDER BY m.id DESC
  ) lm
  LEFT JOIN Users lmu ON lmu.id = lm.senderId
  WHERE cm.userId = @me AND ${whereClause}`;

export const conversationsRepo = {
  async roomIdsForUser(userId) {
    const result = await (await request())
      .input('me', sql.BigInt, userId)
      .query(`SELECT conversationId FROM ConversationMember WHERE userId = @me AND status IN ('active', 'request')`);
    return result.recordset.map((r) => r.conversationId);
  },

  // Hội thoại + membership của userId (membership = null nếu chưa từng là thành viên)
  async getContext(conversationId, userId, tx) {
    const result = await (await request(tx))
      .input('id', sql.BigInt, conversationId)
      .input('me', sql.BigInt, userId)
      .query(`
        SELECT c.id, c.type, c.name, c.avatarUrl, c.creatorId, c.personalKey, c.lastMessageId, c.lastMessageAt, c.createdAt,
               cm.role, cm.status, cm.lastReadMessageId, cm.lastDeliveredMessageId, cm.clearedBeforeMessageId,
               cm.mutedUntil, cm.archivedAt, cm.joinedAt
        FROM Conversation c
        LEFT JOIN ConversationMember cm ON cm.conversationId = c.id AND cm.userId = @me
        WHERE c.id = @id;
      `);
    const row = result.recordset[0];
    if (!row) return { conversation: null, membership: null };
    const { role, status, lastReadMessageId, lastDeliveredMessageId, clearedBeforeMessageId, mutedUntil, archivedAt, joinedAt, ...conversation } = row;
    return {
      conversation,
      membership: status
        ? { role, status, lastReadMessageId, lastDeliveredMessageId, clearedBeforeMessageId, mutedUntil, archivedAt, joinedAt }
        : null,
    };
  },

  async listForUser({ userId, folder, beforeAt, beforeId, limit }) {
    const result = await (await request())
      .input('me', sql.BigInt, userId)
      .input('limit', sql.Int, limit)
      .input('beforeAt', sql.DateTime2(3), beforeAt ?? null)
      .input('beforeId', sql.BigInt, beforeId ?? null)
      .query(`
        ${conversationSelect(`${FOLDER_FILTERS[folder]} AND lm.id IS NOT NULL
          AND (@beforeAt IS NULL
               OR COALESCE(c.lastMessageAt, c.createdAt) < @beforeAt
               OR (COALESCE(c.lastMessageAt, c.createdAt) = @beforeAt AND c.id < @beforeId))`, { top: true })}
        ORDER BY activityAt DESC, c.id DESC;
      `);
    return result.recordset;
  },

  async getForUser(conversationId, userId) {
    const result = await (await request())
      .input('me', sql.BigInt, userId)
      .input('id', sql.BigInt, conversationId)
      .query(conversationSelect(`c.id = @id AND cm.status IN ('active', 'request')`));
    return result.recordset[0] ?? null;
  },

  // Số tin chưa đọc theo thư mục (cho badge điều hướng)
  async unreadSummary(userId) {
    const result = await (await request())
      .input('me', sql.BigInt, userId)
      .query(`
        SELECT
          SUM(CASE WHEN cm.status = 'active' AND cm.archivedAt IS NULL
                    AND (cm.mutedUntil IS NULL OR cm.mutedUntil < SYSUTCDATETIME()) AND u.hasUnread = 1 THEN 1 ELSE 0 END) AS inbox,
          SUM(CASE WHEN cm.status = 'request' AND u.hasUnread = 1 THEN 1 ELSE 0 END) AS requests
        FROM ConversationMember cm
        CROSS APPLY (
          SELECT CASE WHEN EXISTS (
            SELECT 1 FROM Message m
            WHERE m.conversationId = cm.conversationId AND m.id > cm.lastReadMessageId
              AND m.id > cm.clearedBeforeMessageId AND m.senderId <> @me AND m.deletedAt IS NULL
          ) THEN 1 ELSE 0 END AS hasUnread
        ) u
        WHERE cm.userId = @me;
      `);
    const row = result.recordset[0] ?? {};
    return { inbox: row.inbox ?? 0, requests: row.requests ?? 0 };
  },

  // Thành viên đang active/request của nhiều hội thoại
  async membersOf(conversationIds) {
    if (conversationIds.length === 0) return [];
    const result = await (await request())
      .input('ids', sql.VarChar(sql.MAX), conversationIds.join(','))
      .query(`
        SELECT cm.conversationId, cm.userId, u.fullName, u.avatarUrl, u.lastActiveAt, cm.role, cm.status, cm.nickname,
               cm.lastReadMessageId, cm.lastDeliveredMessageId, cm.joinedAt
        FROM ConversationMember cm
        JOIN STRING_SPLIT(@ids, ',') s ON cm.conversationId = TRY_CAST(s.value AS BIGINT)
        JOIN Users u ON u.id = cm.userId
        WHERE cm.status IN ('active', 'request')
        ORDER BY cm.conversationId, cm.joinedAt, cm.userId;
      `);
    return result.recordset;
  },

  async activeMemberIds(conversationId, tx) {
    const result = await (await request(tx))
      .input('id', sql.BigInt, conversationId)
      .query(`SELECT userId FROM ConversationMember WHERE conversationId = @id AND status = 'active'`);
    return result.recordset.map((r) => r.userId);
  },

  async memberIds(conversationId, statuses, tx) {
    const result = await (await request(tx))
      .input('id', sql.BigInt, conversationId)
      .input('statuses', sql.VarChar(100), statuses.join(','))
      .query(`
        SELECT userId, status, role FROM ConversationMember
        WHERE conversationId = @id AND status IN (SELECT value FROM STRING_SPLIT(@statuses, ','));
      `);
    return result.recordset;
  },

  async getMember(conversationId, userId, tx) {
    const result = await (await request(tx))
      .input('id', sql.BigInt, conversationId)
      .input('userId', sql.BigInt, userId)
      .query('SELECT userId, role, status, joinedAt FROM ConversationMember WHERE conversationId = @id AND userId = @userId');
    return result.recordset[0] ?? null;
  },

  // Các block giữa viewer và những người khác (dùng cho chat 1-1)
  async blocksInvolving(viewerId, otherIds) {
    if (otherIds.length === 0) return [];
    const result = await (await request())
      .input('me', sql.BigInt, viewerId)
      .input('ids', sql.VarChar(sql.MAX), otherIds.join(','))
      .query(`
        SELECT blockerId, blockedId FROM UserBlock
        WHERE (blockerId = @me AND blockedId IN (SELECT TRY_CAST(value AS BIGINT) FROM STRING_SPLIT(@ids, ',')))
           OR (blockedId = @me AND blockerId IN (SELECT TRY_CAST(value AS BIGINT) FROM STRING_SPLIT(@ids, ',')));
      `);
    return result.recordset;
  },

  async findByPersonalKey(personalKey, tx) {
    const result = await (await request(tx))
      .input('key', sql.VarChar(41), personalKey)
      .query('SELECT id FROM Conversation WHERE personalKey = @key');
    return result.recordset[0]?.id ?? null;
  },

  async create({ type, name, avatarUrl, creatorId, personalKey }, tx) {
    const result = await (await request(tx))
      .input('type', sql.VarChar(10), type)
      .input('name', sql.NVarChar(100), name ?? null)
      .input('avatarUrl', sql.NVarChar(300), avatarUrl ?? null)
      .input('creatorId', sql.BigInt, creatorId)
      .input('personalKey', sql.VarChar(41), personalKey ?? null)
      .query(`
        INSERT INTO Conversation (type, name, avatarUrl, creatorId, personalKey)
        OUTPUT inserted.id
        VALUES (@type, @name, @avatarUrl, @creatorId, @personalKey);
      `);
    return result.recordset[0].id;
  },

  // Thêm mới hoặc kích hoạt lại thành viên (người từng rời/bị xóa)
  async upsertMember({ conversationId, userId, role, status, lastReadMessageId = '0' }, tx) {
    await (await request(tx))
      .input('id', sql.BigInt, conversationId)
      .input('userId', sql.BigInt, userId)
      .input('role', sql.VarChar(10), role)
      .input('status', sql.VarChar(10), status)
      .input('lastRead', sql.BigInt, lastReadMessageId)
      .query(`
        IF EXISTS (SELECT 1 FROM ConversationMember WHERE conversationId = @id AND userId = @userId)
          UPDATE ConversationMember
          SET role = @role, status = @status, joinedAt = SYSUTCDATETIME(), leftAt = NULL,
              lastReadMessageId = @lastRead, lastDeliveredMessageId = @lastRead, clearedBeforeMessageId = 0,
              mutedUntil = NULL, archivedAt = NULL
          WHERE conversationId = @id AND userId = @userId;
        ELSE
          INSERT INTO ConversationMember (conversationId, userId, role, status, lastReadMessageId, lastDeliveredMessageId)
          VALUES (@id, @userId, @role, @status, @lastRead, @lastRead);
      `);
  },

  async setMemberStatus(conversationId, userId, status, tx) {
    await (await request(tx))
      .input('id', sql.BigInt, conversationId)
      .input('userId', sql.BigInt, userId)
      .input('status', sql.VarChar(10), status)
      .query(`
        UPDATE ConversationMember
        SET status = @status,
            leftAt = CASE WHEN @status IN ('left', 'removed') THEN SYSUTCDATETIME() ELSE NULL END
        WHERE conversationId = @id AND userId = @userId;
      `);
  },

  async setRole(conversationId, userId, role, tx) {
    await (await request(tx))
      .input('id', sql.BigInt, conversationId)
      .input('userId', sql.BigInt, userId)
      .input('role', sql.VarChar(10), role)
      .query('UPDATE ConversationMember SET role = @role WHERE conversationId = @id AND userId = @userId');
  },

  async countActiveAdmins(conversationId, tx) {
    const result = await (await request(tx))
      .input('id', sql.BigInt, conversationId)
      .query(`SELECT COUNT(*) AS n FROM ConversationMember WHERE conversationId = @id AND status = 'active' AND role = 'admin'`);
    return result.recordset[0].n;
  },

  async countActiveMembers(conversationId, tx) {
    const result = await (await request(tx))
      .input('id', sql.BigInt, conversationId)
      .query(`SELECT COUNT(*) AS n FROM ConversationMember WHERE conversationId = @id AND status = 'active'`);
    return result.recordset[0].n;
  },

  // Thành viên active tham gia sớm nhất (để tự động làm admin khi admin cuối cùng rời nhóm)
  async oldestActiveMember(conversationId, tx) {
    const result = await (await request(tx))
      .input('id', sql.BigInt, conversationId)
      .query(`
        SELECT TOP 1 userId FROM ConversationMember
        WHERE conversationId = @id AND status = 'active'
        ORDER BY joinedAt, userId;
      `);
    return result.recordset[0]?.userId ?? null;
  },

  async updateGroup(conversationId, { name, avatarUrl }, tx) {
    await (await request(tx))
      .input('id', sql.BigInt, conversationId)
      .input('name', sql.NVarChar(100), name ?? null)
      .input('setName', sql.Bit, name !== undefined)
      .input('avatarUrl', sql.NVarChar(300), avatarUrl ?? null)
      .input('setAvatar', sql.Bit, avatarUrl !== undefined)
      .query(`
        UPDATE Conversation
        SET name = CASE WHEN @setName = 1 THEN @name ELSE name END,
            avatarUrl = CASE WHEN @setAvatar = 1 THEN @avatarUrl ELSE avatarUrl END
        WHERE id = @id;
      `);
  },

  async setLastMessage(conversationId, messageId, tx) {
    await (await request(tx))
      .input('id', sql.BigInt, conversationId)
      .input('messageId', sql.BigInt, messageId)
      .query(`
        UPDATE Conversation
        SET lastMessageId = @messageId,
            lastMessageAt = (SELECT createdAt FROM Message WHERE id = @messageId)
        WHERE id = @id;
        -- có tin mới thì hội thoại tự ra khỏi mục lưu trữ (giống Messenger)
        UPDATE ConversationMember SET archivedAt = NULL
        WHERE conversationId = @id AND archivedAt IS NOT NULL;
      `);
  },

  async updateSettings(conversationId, userId, { mutedUntil, archived }) {
    const result = await (await request())
      .input('id', sql.BigInt, conversationId)
      .input('userId', sql.BigInt, userId)
      .input('setMuted', sql.Bit, mutedUntil !== undefined)
      .input('mutedUntil', sql.DateTime2(3), mutedUntil ?? null)
      .input('setArchived', sql.Bit, archived !== undefined)
      .input('archived', sql.Bit, archived ?? false)
      .query(`
        UPDATE ConversationMember
        SET mutedUntil = CASE WHEN @setMuted = 1 THEN @mutedUntil ELSE mutedUntil END,
            archivedAt = CASE
              WHEN @setArchived = 0 THEN archivedAt
              WHEN @archived = 1 THEN COALESCE(archivedAt, SYSUTCDATETIME())
              ELSE NULL END
        OUTPUT inserted.mutedUntil, inserted.archivedAt
        WHERE conversationId = @id AND userId = @userId;
      `);
    return result.recordset[0];
  },

  // Con trỏ chỉ tăng; trả về giá trị mới hoặc null nếu không đổi
  async advanceRead(conversationId, userId, messageId) {
    const result = await (await request())
      .input('id', sql.BigInt, conversationId)
      .input('userId', sql.BigInt, userId)
      .input('messageId', sql.BigInt, messageId)
      .query(`
        UPDATE ConversationMember
        SET lastReadMessageId = @messageId,
            lastDeliveredMessageId = CASE WHEN lastDeliveredMessageId < @messageId THEN @messageId ELSE lastDeliveredMessageId END
        OUTPUT inserted.lastReadMessageId, inserted.lastDeliveredMessageId
        WHERE conversationId = @id AND userId = @userId AND lastReadMessageId < @messageId;
      `);
    return result.recordset[0] ?? null;
  },

  async advanceDelivered(conversationId, userId, messageId) {
    const result = await (await request())
      .input('id', sql.BigInt, conversationId)
      .input('userId', sql.BigInt, userId)
      .input('messageId', sql.BigInt, messageId)
      .query(`
        UPDATE ConversationMember
        SET lastDeliveredMessageId = @messageId
        OUTPUT inserted.lastDeliveredMessageId
        WHERE conversationId = @id AND userId = @userId AND status = 'active' AND lastDeliveredMessageId < @messageId;
      `);
    return result.recordset[0] ?? null;
  },

  // Người gửi coi như đã đọc/đã nhận tin của chính mình
  async markOwnMessage(conversationId, userId, messageId, tx) {
    await (await request(tx))
      .input('id', sql.BigInt, conversationId)
      .input('userId', sql.BigInt, userId)
      .input('messageId', sql.BigInt, messageId)
      .query(`
        UPDATE ConversationMember
        SET lastReadMessageId = @messageId, lastDeliveredMessageId = @messageId
        WHERE conversationId = @id AND userId = @userId;
      `);
  },

  // Xóa hội thoại phía tôi: ẩn mọi tin hiện có
  async clearHistory(conversationId, userId) {
    await (await request())
      .input('id', sql.BigInt, conversationId)
      .input('userId', sql.BigInt, userId)
      .query(`
        UPDATE cm
        SET clearedBeforeMessageId = COALESCE(c.lastMessageId, 0),
            lastReadMessageId = CASE WHEN cm.lastReadMessageId < COALESCE(c.lastMessageId, 0) THEN COALESCE(c.lastMessageId, 0) ELSE cm.lastReadMessageId END,
            archivedAt = NULL
        FROM ConversationMember cm JOIN Conversation c ON c.id = cm.conversationId
        WHERE cm.conversationId = @id AND cm.userId = @userId;
      `);
  },

  // Kết bạn xong: tin nhắn chờ giữa hai người chuyển vào hộp thư chính
  async activatePersonalRequests(personalKey, tx) {
    const result = await (await request(tx))
      .input('key', sql.VarChar(41), personalKey)
      .query(`
        UPDATE cm SET status = 'active'
        OUTPUT inserted.conversationId
        FROM ConversationMember cm JOIN Conversation c ON c.id = cm.conversationId
        WHERE c.personalKey = @key AND cm.status = 'request';
      `);
    return result.recordset[0]?.conversationId ?? null;
  },

  // Số hội thoại chờ (với người lạ) tôi đã mở trong 24 giờ qua
  async countRequestsStartedSince(userId, since) {
    const result = await (await request())
      .input('me', sql.BigInt, userId)
      .input('since', sql.DateTime2(3), since)
      .query(`
        SELECT COUNT(*) AS n
        FROM Conversation c
        JOIN ConversationMember other ON other.conversationId = c.id AND other.userId <> @me AND other.status = 'request'
        WHERE c.type = 'personal' AND c.creatorId = @me AND c.createdAt >= @since;
      `);
    return result.recordset[0].n;
  },
};
