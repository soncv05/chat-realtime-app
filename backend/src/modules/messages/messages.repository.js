import { request, sql } from '../../db/pool.js';
import { likePattern } from '../users/users.repository.js';

const MESSAGE_SELECT = `
  SELECT m.id, m.conversationId, m.clientMessageId, m.type, m.content, m.systemPayload,
         m.createdAt, m.editedAt, m.deletedAt,
         m.senderId, su.fullName AS senderName, su.avatarUrl AS senderAvatarUrl,
         r.id AS replyId, r.senderId AS replySenderId, ru.fullName AS replySenderName, r.type AS replyType,
         LEFT(r.content, 200) AS replyContent, r.deletedAt AS replyDeletedAt
  FROM Message m
  JOIN Users su ON su.id = m.senderId
  LEFT JOIN Message r ON r.id = m.replyToMessageId
  LEFT JOIN Users ru ON ru.id = r.senderId`;

// Tin @me được thấy trong hội thoại: sau mốc "xóa phía tôi" và không bị "gỡ phía tôi"
const VISIBLE = `
  m.conversationId = @conversationId AND m.id > @clearedBefore
  AND NOT EXISTS (SELECT 1 FROM MessageHidden h WHERE h.userId = @me AND h.messageId = m.id)`;

const withVisibility = async ({ conversationId, viewerId, clearedBefore }) =>
  (await request())
    .input('conversationId', sql.BigInt, conversationId)
    .input('me', sql.BigInt, viewerId)
    .input('clearedBefore', sql.BigInt, clearedBefore ?? '0');

export const messagesRepo = {
  async insert({ conversationId, senderId, clientMessageId, type, content, systemPayload, replyToMessageId }, tx) {
    const result = await (await request(tx))
      .input('conversationId', sql.BigInt, conversationId)
      .input('senderId', sql.BigInt, senderId)
      .input('clientMessageId', sql.UniqueIdentifier, clientMessageId ?? null)
      .input('type', sql.VarChar(10), type)
      .input('content', sql.NVarChar(sql.MAX), content ?? null)
      .input('systemPayload', sql.NVarChar(sql.MAX), systemPayload ? JSON.stringify(systemPayload) : null)
      .input('replyTo', sql.BigInt, replyToMessageId ?? null)
      .query(`
        INSERT INTO Message (conversationId, senderId, clientMessageId, type, content, systemPayload, replyToMessageId)
        OUTPUT inserted.id
        VALUES (@conversationId, @senderId, @clientMessageId, @type, @content, @systemPayload, @replyTo);
      `);
    return result.recordset[0].id;
  },

  async findById(id, tx) {
    const result = await (await request(tx))
      .input('id', sql.BigInt, id)
      .query(`
        SELECT id, conversationId, senderId, clientMessageId, type, content, createdAt, editedAt, deletedAt
        FROM Message WHERE id = @id;
      `);
    return result.recordset[0] ?? null;
  },

  async findByClientId(senderId, clientMessageId) {
    const result = await (await request())
      .input('senderId', sql.BigInt, senderId)
      .input('clientMessageId', sql.UniqueIdentifier, clientMessageId)
      .query('SELECT id, conversationId FROM Message WHERE senderId = @senderId AND clientMessageId = @clientMessageId');
    return result.recordset[0] ?? null;
  },

  async isHiddenFor(messageId, userId) {
    const result = await (await request())
      .input('messageId', sql.BigInt, messageId)
      .input('me', sql.BigInt, userId)
      .query('SELECT 1 AS hidden FROM MessageHidden WHERE userId = @me AND messageId = @messageId');
    return result.recordset.length > 0;
  },

  async findRowsByIds(ids) {
    if (ids.length === 0) return [];
    const result = await (await request())
      .input('ids', sql.VarChar(sql.MAX), ids.join(','))
      .query(`${MESSAGE_SELECT} WHERE m.id IN (SELECT TRY_CAST(value AS BIGINT) FROM STRING_SPLIT(@ids, ',')) ORDER BY m.id`);
    return result.recordset;
  },

  // Trang tin cũ hơn `before` (hoặc mới nhất), trả về theo thứ tự id giảm dần
  async pageBefore({ conversationId, viewerId, clearedBefore, before, take }) {
    const result = await (await withVisibility({ conversationId, viewerId, clearedBefore }))
      .input('before', sql.BigInt, before ?? null)
      .input('take', sql.Int, take)
      .query(`
        ${MESSAGE_SELECT.replace('SELECT', 'SELECT TOP (@take)')}
        WHERE ${VISIBLE} AND (@before IS NULL OR m.id < @before)
        ORDER BY m.id DESC;
      `);
    return result.recordset;
  },

  // Trang tin mới hơn `after` (inclusive = true thì gồm cả after), thứ tự id tăng dần
  async pageAfter({ conversationId, viewerId, clearedBefore, after, take, inclusive = false }) {
    const result = await (await withVisibility({ conversationId, viewerId, clearedBefore }))
      .input('after', sql.BigInt, after)
      .input('take', sql.Int, take)
      .query(`
        ${MESSAGE_SELECT.replace('SELECT', 'SELECT TOP (@take)')}
        WHERE ${VISIBLE} AND m.id ${inclusive ? '>=' : '>'} @after
        ORDER BY m.id ASC;
      `);
    return result.recordset;
  },

  async search({ conversationId, viewerId, clearedBefore, q, limit }) {
    const result = await (await withVisibility({ conversationId, viewerId, clearedBefore }))
      .input('pattern', sql.NVarChar(400), likePattern(q))
      .input('limit', sql.Int, limit)
      .query(`
        ${MESSAGE_SELECT.replace('SELECT', 'SELECT TOP (@limit)')}
        WHERE ${VISIBLE} AND m.type <> 'system' AND m.deletedAt IS NULL
          AND m.content COLLATE Latin1_General_100_CI_AI LIKE @pattern ESCAPE '\\'
        ORDER BY m.id DESC;
      `);
    return result.recordset;
  },

  async attachmentsFor(messageIds) {
    if (messageIds.length === 0) return [];
    const result = await (await request())
      .input('ids', sql.VarChar(sql.MAX), messageIds.join(','))
      .query(`
        SELECT id, messageId, kind, mimeType, sizeBytes, width, height, originalName
        FROM MessageAttachment
        WHERE messageId IN (SELECT TRY_CAST(value AS BIGINT) FROM STRING_SPLIT(@ids, ','))
        ORDER BY id;
      `);
    return result.recordset;
  },

  async reactionsFor(messageIds) {
    if (messageIds.length === 0) return [];
    const result = await (await request())
      .input('ids', sql.VarChar(sql.MAX), messageIds.join(','))
      .query(`
        SELECT messageId, userId, emoji, createdAt
        FROM MessageReaction
        WHERE messageId IN (SELECT TRY_CAST(value AS BIGINT) FROM STRING_SPLIT(@ids, ','))
        ORDER BY createdAt;
      `);
    return result.recordset;
  },

  async updateContent(id, content) {
    const result = await (await request())
      .input('id', sql.BigInt, id)
      .input('content', sql.NVarChar(sql.MAX), content)
      .query(`
        UPDATE Message SET content = @content, editedAt = SYSUTCDATETIME()
        OUTPUT inserted.content, inserted.editedAt
        WHERE id = @id;
      `);
    return result.recordset[0];
  },

  // Thu hồi: xóa nội dung, reaction và file đính kèm; trả về storageKey để xóa file sau khi commit
  async markDeleted(id, tx) {
    const result = await (await request(tx))
      .input('id', sql.BigInt, id)
      .query(`
        DECLARE @keys TABLE (storageKey NVARCHAR(300));
        DELETE FROM MessageAttachment OUTPUT deleted.storageKey INTO @keys WHERE messageId = @id;
        DELETE FROM MessageReaction WHERE messageId = @id;
        UPDATE Message SET content = NULL, deletedAt = SYSUTCDATETIME() WHERE id = @id;
        SELECT storageKey FROM @keys;
        SELECT deletedAt FROM Message WHERE id = @id;
      `);
    return { storageKeys: result.recordsets[0].map((r) => r.storageKey), deletedAt: result.recordsets[1][0].deletedAt };
  },

  async hide(messageId, userId) {
    await (await request())
      .input('messageId', sql.BigInt, messageId)
      .input('me', sql.BigInt, userId)
      .query(`
        IF NOT EXISTS (SELECT 1 FROM MessageHidden WHERE userId = @me AND messageId = @messageId)
          INSERT INTO MessageHidden (messageId, userId) VALUES (@messageId, @me);
      `);
  },

  async setReaction(messageId, userId, emoji) {
    await (await request())
      .input('messageId', sql.BigInt, messageId)
      .input('me', sql.BigInt, userId)
      .input('emoji', sql.NVarChar(16), emoji)
      .query(`
        UPDATE MessageReaction SET emoji = @emoji, createdAt = SYSUTCDATETIME()
        WHERE messageId = @messageId AND userId = @me;
        IF @@ROWCOUNT = 0
          INSERT INTO MessageReaction (messageId, userId, emoji) VALUES (@messageId, @me, @emoji);
      `);
  },

  async removeReaction(messageId, userId) {
    const result = await (await request())
      .input('messageId', sql.BigInt, messageId)
      .input('me', sql.BigInt, userId)
      .query('DELETE FROM MessageReaction WHERE messageId = @messageId AND userId = @me');
    return result.rowsAffected[0] > 0;
  },
};

export const attachmentsRepo = {
  async create({ uploaderId, kind, storageKey, mimeType, sizeBytes, width, height, originalName }) {
    const result = await (await request())
      .input('uploaderId', sql.BigInt, uploaderId)
      .input('kind', sql.VarChar(10), kind)
      .input('storageKey', sql.NVarChar(300), storageKey)
      .input('mimeType', sql.VarChar(150), mimeType)
      .input('sizeBytes', sql.BigInt, sizeBytes)
      .input('width', sql.Int, width ?? null)
      .input('height', sql.Int, height ?? null)
      .input('originalName', sql.NVarChar(260), originalName)
      .query(`
        INSERT INTO MessageAttachment (uploaderId, kind, storageKey, mimeType, sizeBytes, width, height, originalName)
        OUTPUT inserted.id, inserted.kind, inserted.mimeType, inserted.sizeBytes, inserted.width, inserted.height, inserted.originalName
        VALUES (@uploaderId, @kind, @storageKey, @mimeType, @sizeBytes, @width, @height, @originalName);
      `);
    return result.recordset[0];
  },

  async findById(id) {
    const result = await (await request())
      .input('id', sql.BigInt, id)
      .query(`
        SELECT a.id, a.messageId, a.conversationId, a.uploaderId, a.kind, a.storageKey, a.mimeType, a.sizeBytes,
               a.originalName, m.deletedAt AS messageDeletedAt
        FROM MessageAttachment a LEFT JOIN Message m ON m.id = a.messageId
        WHERE a.id = @id;
      `);
    return result.recordset[0] ?? null;
  },

  // Các file của tôi chưa gắn vào tin nào
  async findPendingOwned(ids, uploaderId, tx) {
    const result = await (await request(tx))
      .input('ids', sql.VarChar(sql.MAX), ids.join(','))
      .input('me', sql.BigInt, uploaderId)
      .query(`
        SELECT id, kind FROM MessageAttachment
        WHERE uploaderId = @me AND messageId IS NULL
          AND id IN (SELECT TRY_CAST(value AS BIGINT) FROM STRING_SPLIT(@ids, ','));
      `);
    return result.recordset;
  },

  // Chỉ gắn file chưa thuộc tin nào của đúng người upload; trả về số file đã gắn
  async attach(ids, { messageId, conversationId, uploaderId }, tx) {
    const result = await (await request(tx))
      .input('ids', sql.VarChar(sql.MAX), ids.join(','))
      .input('messageId', sql.BigInt, messageId)
      .input('conversationId', sql.BigInt, conversationId)
      .input('me', sql.BigInt, uploaderId)
      .query(`
        UPDATE MessageAttachment SET messageId = @messageId, conversationId = @conversationId
        WHERE messageId IS NULL AND uploaderId = @me
          AND id IN (SELECT TRY_CAST(value AS BIGINT) FROM STRING_SPLIT(@ids, ','));
      `);
    return result.rowsAffected[0];
  },

  // Thư viện file trong hội thoại (cho bảng thông tin)
  async listForConversation({ conversationId, viewerId, clearedBefore, kinds, before, limit }) {
    const result = await (await request())
      .input('conversationId', sql.BigInt, conversationId)
      .input('me', sql.BigInt, viewerId)
      .input('clearedBefore', sql.BigInt, clearedBefore ?? '0')
      .input('kinds', sql.VarChar(100), kinds.join(','))
      .input('before', sql.BigInt, before ?? null)
      .input('limit', sql.Int, limit)
      .query(`
        SELECT TOP (@limit) a.id, a.messageId, a.kind, a.mimeType, a.sizeBytes, a.width, a.height, a.originalName,
               m.createdAt, m.senderId
        FROM MessageAttachment a
        JOIN Message m ON m.id = a.messageId
        WHERE a.conversationId = @conversationId
          AND a.kind IN (SELECT value FROM STRING_SPLIT(@kinds, ','))
          AND m.deletedAt IS NULL AND m.id > @clearedBefore
          AND NOT EXISTS (SELECT 1 FROM MessageHidden h WHERE h.userId = @me AND h.messageId = m.id)
          AND (@before IS NULL OR a.id < @before)
        ORDER BY a.id DESC;
      `);
    return result.recordset;
  },

  async deleteOrphans(olderThan) {
    const result = await (await request())
      .input('olderThan', sql.DateTime2(3), olderThan)
      .query(`
        DELETE FROM MessageAttachment
        OUTPUT deleted.storageKey
        WHERE messageId IS NULL AND createdAt < @olderThan;
      `);
    return result.recordset.map((r) => r.storageKey);
  },
};
