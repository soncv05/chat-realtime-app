import { request, sql } from '../../db/pool.js';

const PUBLIC_COLUMNS = 'u.id, u.fullName, u.avatarUrl';

// Escape ký tự đặc biệt của LIKE trong chuỗi người dùng nhập
export const likePattern = (text) => `%${text.replace(/[\\%_[]/g, (c) => `\\${c}`)}%`;

export const usersRepo = {
  async create({ fullName, email, hashedPassword }) {
    const result = await (await request())
      .input('fullName', sql.NVarChar(60), fullName)
      .input('email', sql.NVarChar(120), email)
      .input('hashedPassword', sql.NVarChar(100), hashedPassword)
      .query(`
        INSERT INTO Users (fullName, email, hashedPassword)
        OUTPUT inserted.id, inserted.fullName, inserted.email, inserted.avatarUrl, inserted.createdAt
        VALUES (@fullName, @email, @hashedPassword);
      `);
    return result.recordset[0];
  },

  async findById(id) {
    const result = await (await request())
      .input('id', sql.BigInt, id)
      .query('SELECT id, fullName, email, avatarUrl, lastActiveAt, createdAt FROM Users WHERE id = @id');
    return result.recordset[0] ?? null;
  },

  async findByEmailWithPassword(email) {
    const result = await (await request())
      .input('email', sql.NVarChar(120), email)
      .query('SELECT id, fullName, email, avatarUrl, hashedPassword, createdAt FROM Users WHERE email = @email');
    return result.recordset[0] ?? null;
  },

  async update(id, { fullName, avatarUrl }) {
    const result = await (await request())
      .input('id', sql.BigInt, id)
      .input('fullName', sql.NVarChar(60), fullName ?? null)
      .input('avatarUrl', sql.NVarChar(300), avatarUrl ?? null)
      .input('setAvatar', sql.Bit, avatarUrl !== undefined)
      .query(`
        UPDATE Users
        SET fullName = COALESCE(@fullName, fullName),
            avatarUrl = CASE WHEN @setAvatar = 1 THEN @avatarUrl ELSE avatarUrl END,
            updatedAt = SYSUTCDATETIME()
        OUTPUT inserted.id, inserted.fullName, inserted.email, inserted.avatarUrl, inserted.createdAt
        WHERE id = @id;
      `);
    return result.recordset[0] ?? null;
  },

  async touchLastActive(id) {
    await (await request())
      .input('id', sql.BigInt, id)
      .query('UPDATE Users SET lastActiveAt = SYSUTCDATETIME() WHERE id = @id');
  },

  async findPublicByIds(ids) {
    if (ids.length === 0) return [];
    const result = await (await request())
      .input('ids', sql.VarChar(sql.MAX), ids.join(','))
      .query(`
        SELECT ${PUBLIC_COLUMNS}, u.lastActiveAt
        FROM Users u
        JOIN STRING_SPLIT(@ids, ',') s ON u.id = TRY_CAST(s.value AS BIGINT);
      `);
    return result.recordset;
  },

  // Tìm theo tên (không phân biệt dấu/hoa thường) hoặc email chính xác; bỏ qua người chặn/bị chặn
  async search({ viewerId, q, limit = 20 }) {
    const result = await (await request())
      .input('me', sql.BigInt, viewerId)
      .input('pattern', sql.NVarChar(200), likePattern(q))
      .input('email', sql.NVarChar(120), q.toLowerCase())
      .input('limit', sql.Int, limit)
      .query(`
        SELECT TOP (@limit) ${PUBLIC_COLUMNS},
          CASE
            WHEN fr.isFriend = 1 THEN 'friend'
            WHEN rs.id IS NOT NULL THEN 'request_sent'
            WHEN rr.id IS NOT NULL THEN 'request_received'
            ELSE 'none'
          END AS relationship,
          COALESCE(rs.id, rr.id) AS requestId
        FROM Users u
        LEFT JOIN FriendRequest rs ON rs.senderId = @me AND rs.receiverId = u.id
        LEFT JOIN FriendRequest rr ON rr.senderId = u.id AND rr.receiverId = @me
        OUTER APPLY (
          SELECT 1 AS isFriend
          WHERE EXISTS (SELECT 1 FROM Friendship f
                        WHERE (f.user1Id = @me AND f.user2Id = u.id) OR (f.user2Id = @me AND f.user1Id = u.id))
        ) fr
        WHERE u.id <> @me
          AND NOT EXISTS (
            SELECT 1 FROM UserBlock b
            WHERE (b.blockerId = @me AND b.blockedId = u.id) OR (b.blockerId = u.id AND b.blockedId = @me)
          )
          AND (u.fullName COLLATE Latin1_General_100_CI_AI LIKE @pattern ESCAPE '\\' OR u.email = @email)
        ORDER BY CASE WHEN fr.isFriend = 1 THEN 0 WHEN rr.id IS NOT NULL THEN 1 ELSE 2 END, u.fullName;
      `);
    return result.recordset;
  },

  async relationship(viewerId, otherId) {
    const result = await (await request())
      .input('me', sql.BigInt, viewerId)
      .input('other', sql.BigInt, otherId)
      .query(`
        SELECT
          CASE WHEN EXISTS (SELECT 1 FROM Friendship f
                            WHERE (f.user1Id = @me AND f.user2Id = @other) OR (f.user2Id = @me AND f.user1Id = @other))
               THEN 1 ELSE 0 END AS isFriend,
          (SELECT id FROM FriendRequest WHERE senderId = @me AND receiverId = @other) AS sentRequestId,
          (SELECT id FROM FriendRequest WHERE senderId = @other AND receiverId = @me) AS receivedRequestId,
          CASE WHEN EXISTS (SELECT 1 FROM UserBlock WHERE blockerId = @me AND blockedId = @other) THEN 1 ELSE 0 END AS blockedByMe,
          CASE WHEN EXISTS (SELECT 1 FROM UserBlock WHERE blockerId = @other AND blockedId = @me) THEN 1 ELSE 0 END AS blockedByThem;
      `);
    const row = result.recordset[0];
    return {
      isFriend: Boolean(row.isFriend),
      sentRequestId: row.sentRequestId,
      receivedRequestId: row.receivedRequestId,
      blockedByMe: Boolean(row.blockedByMe),
      blockedByThem: Boolean(row.blockedByThem),
    };
  },

  // ---- Chặn ----
  async block(blockerId, blockedId, tx) {
    await (await request(tx))
      .input('blocker', sql.BigInt, blockerId)
      .input('blocked', sql.BigInt, blockedId)
      .query(`
        IF NOT EXISTS (SELECT 1 FROM UserBlock WHERE blockerId = @blocker AND blockedId = @blocked)
          INSERT INTO UserBlock (blockerId, blockedId) VALUES (@blocker, @blocked);
      `);
  },

  async unblock(blockerId, blockedId) {
    const result = await (await request())
      .input('blocker', sql.BigInt, blockerId)
      .input('blocked', sql.BigInt, blockedId)
      .query('DELETE FROM UserBlock WHERE blockerId = @blocker AND blockedId = @blocked');
    return result.rowsAffected[0] > 0;
  },

  async listBlocked(blockerId) {
    const result = await (await request())
      .input('me', sql.BigInt, blockerId)
      .query(`
        SELECT ${PUBLIC_COLUMNS}, b.createdAt AS blockedAt
        FROM UserBlock b JOIN Users u ON u.id = b.blockedId
        WHERE b.blockerId = @me
        ORDER BY b.createdAt DESC;
      `);
    return result.recordset;
  },

  async isBlockedEitherWay(a, b, tx) {
    const result = await (await request(tx))
      .input('a', sql.BigInt, a)
      .input('b', sql.BigInt, b)
      .query(`
        SELECT CASE WHEN EXISTS (
          SELECT 1 FROM UserBlock
          WHERE (blockerId = @a AND blockedId = @b) OR (blockerId = @b AND blockedId = @a)
        ) THEN 1 ELSE 0 END AS blocked;
      `);
    return Boolean(result.recordset[0].blocked);
  },

  // ---- Presence ----
  // Những người được thấy trạng thái online của userId: bạn bè + người cùng hội thoại (cả hai đều active)
  async presenceAudience(userId) {
    const result = await (await request())
      .input('me', sql.BigInt, userId)
      .query(`
        SELECT user2Id AS id FROM Friendship WHERE user1Id = @me
        UNION SELECT user1Id FROM Friendship WHERE user2Id = @me
        UNION
        SELECT other.userId
        FROM ConversationMember mine
        JOIN ConversationMember other
          ON other.conversationId = mine.conversationId AND other.userId <> @me AND other.status = 'active'
        WHERE mine.userId = @me AND mine.status = 'active';
      `);
    return result.recordset.map((r) => r.id);
  },

  async filterPresenceVisible(viewerId, ids) {
    if (ids.length === 0) return [];
    const result = await (await request())
      .input('me', sql.BigInt, viewerId)
      .input('ids', sql.VarChar(sql.MAX), ids.join(','))
      .query(`
        SELECT u.id, u.lastActiveAt
        FROM Users u
        JOIN STRING_SPLIT(@ids, ',') s ON u.id = TRY_CAST(s.value AS BIGINT)
        WHERE u.id = @me
           OR EXISTS (SELECT 1 FROM Friendship f
                      WHERE (f.user1Id = @me AND f.user2Id = u.id) OR (f.user2Id = @me AND f.user1Id = u.id))
           OR EXISTS (SELECT 1 FROM ConversationMember mine
                      JOIN ConversationMember other ON other.conversationId = mine.conversationId
                      WHERE mine.userId = @me AND mine.status = 'active'
                        AND other.userId = u.id AND other.status = 'active');
      `);
    return result.recordset;
  },
};
