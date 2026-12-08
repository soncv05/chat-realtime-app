import { request, sql } from '../../db/pool.js';

const ACTIVE = `('ringing', 'ongoing')`;

export const callsRepo = {
  async create({ conversationId, initiatorId, mediaType, roomName }, tx) {
    const result = await (await request(tx))
      .input('conversationId', sql.BigInt, conversationId)
      .input('initiatorId', sql.BigInt, initiatorId)
      .input('mediaType', sql.VarChar(10), mediaType)
      .input('roomName', sql.VarChar(80), roomName)
      .query(`
        INSERT INTO Call (conversationId, initiatorId, mediaType, status, roomName)
        OUTPUT inserted.id
        VALUES (@conversationId, @initiatorId, @mediaType, 'ringing', @roomName);
      `);
    return result.recordset[0].id;
  },

  async findById(id, tx) {
    const result = await (await request(tx))
      .input('id', sql.BigInt, id)
      .query(`
        SELECT c.id, c.conversationId, c.initiatorId, c.mediaType, c.status, c.roomName, c.createdAt, c.startedAt, c.endedAt,
               conv.type AS conversationType
        FROM Call c JOIN Conversation conv ON conv.id = c.conversationId
        WHERE c.id = @id;
      `);
    return result.recordset[0] ?? null;
  },

  async findByRoomName(roomName) {
    const result = await (await request())
      .input('roomName', sql.VarChar(80), roomName)
      .query('SELECT id, conversationId, status FROM Call WHERE roomName = @roomName');
    return result.recordset[0] ?? null;
  },

  async activeForConversation(conversationId, tx) {
    const result = await (await request(tx))
      .input('conversationId', sql.BigInt, conversationId)
      .query(`SELECT id, conversationId, status FROM Call WHERE conversationId = @conversationId AND status IN ${ACTIVE}`);
    return result.recordset[0] ?? null;
  },

  async activeIdsForConversations(conversationIds) {
    if (conversationIds.length === 0) return [];
    const result = await (await request())
      .input('ids', sql.VarChar(sql.MAX), conversationIds.join(','))
      .query(`
        SELECT id, conversationId FROM Call
        WHERE status IN ${ACTIVE}
          AND conversationId IN (SELECT TRY_CAST(value AS BIGINT) FROM STRING_SPLIT(@ids, ','));
      `);
    return result.recordset;
  },

  async listUnfinished() {
    const result = await (await request()).query(`SELECT id, status, roomName FROM Call WHERE status IN ${ACTIVE}`);
    return result.recordset;
  },

  async participants(callIds) {
    if (callIds.length === 0) return [];
    const result = await (await request())
      .input('ids', sql.VarChar(sql.MAX), callIds.join(','))
      .query(`
        SELECT p.callId, p.userId, p.status, p.joinedAt, p.leftAt, u.fullName, u.avatarUrl
        FROM CallParticipant p JOIN Users u ON u.id = p.userId
        WHERE p.callId IN (SELECT TRY_CAST(value AS BIGINT) FROM STRING_SPLIT(@ids, ','))
        ORDER BY p.callId, p.joinedAt, p.userId;
      `);
    return result.recordset;
  },

  async getParticipant(callId, userId, tx) {
    const result = await (await request(tx))
      .input('callId', sql.BigInt, callId)
      .input('userId', sql.BigInt, userId)
      .query('SELECT callId, userId, status FROM CallParticipant WHERE callId = @callId AND userId = @userId');
    return result.recordset[0] ?? null;
  },

  // Thêm hoặc cập nhật trạng thái người tham gia; joinedAt/leftAt tự cập nhật theo trạng thái
  async setParticipant(callId, userId, status, tx) {
    await (await request(tx))
      .input('callId', sql.BigInt, callId)
      .input('userId', sql.BigInt, userId)
      .input('status', sql.VarChar(10), status)
      .query(`
        UPDATE CallParticipant
        SET status = @status,
            joinedAt = CASE WHEN @status = 'joined' THEN SYSUTCDATETIME() ELSE joinedAt END,
            leftAt = CASE WHEN @status = 'left' THEN SYSUTCDATETIME() WHEN @status = 'joined' THEN NULL ELSE leftAt END
        WHERE callId = @callId AND userId = @userId;
        IF @@ROWCOUNT = 0
          INSERT INTO CallParticipant (callId, userId, status, joinedAt)
          VALUES (@callId, @userId, @status, CASE WHEN @status = 'joined' THEN SYSUTCDATETIME() END);
      `);
  },

  // Người dùng đang ở trong một cuộc gọi khác (đã vào, cuộc gọi chưa kết thúc)
  async busyCallOf(userId, tx) {
    const result = await (await request(tx))
      .input('userId', sql.BigInt, userId)
      .query(`
        SELECT TOP 1 c.id FROM CallParticipant p JOIN Call c ON c.id = p.callId
        WHERE p.userId = @userId AND p.status = 'joined' AND c.status IN ${ACTIVE};
      `);
    return result.recordset[0]?.id ?? null;
  },

  async markStarted(callId, tx) {
    await (await request(tx))
      .input('id', sql.BigInt, callId)
      .query(`UPDATE Call SET status = 'ongoing', startedAt = COALESCE(startedAt, SYSUTCDATETIME()) WHERE id = @id AND status = 'ringing'`);
  },

  // Kết thúc: chỉ một lần (điều kiện status đang hoạt động) → trả về true nếu chính lần gọi này kết thúc cuộc gọi
  async finish(callId, status, tx) {
    const result = await (await request(tx))
      .input('id', sql.BigInt, callId)
      .input('status', sql.VarChar(10), status)
      .query(`
        UPDATE Call SET status = @status, endedAt = SYSUTCDATETIME()
        WHERE id = @id AND status IN ${ACTIVE};
        DECLARE @changed INT = @@ROWCOUNT;
        IF @changed > 0
        BEGIN
          UPDATE CallParticipant SET status = 'left', leftAt = SYSUTCDATETIME() WHERE callId = @id AND status = 'joined';
          UPDATE CallParticipant SET status = 'missed' WHERE callId = @id AND status = 'invited';
        END
        SELECT @changed AS changed;
      `);
    return result.recordset[0].changed > 0;
  },

  // Hết giờ đổ chuông: ai chưa trả lời thì thành "nhỡ"
  async expireInvites(callId) {
    await (await request())
      .input('id', sql.BigInt, callId)
      .query(`UPDATE CallParticipant SET status = 'missed' WHERE callId = @id AND status = 'invited'`);
  },
};
