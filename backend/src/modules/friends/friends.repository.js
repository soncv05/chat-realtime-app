import { request, sql } from '../../db/pool.js';
import { orderPair } from '../../shared/ids.js';

const REQUEST_SELECT = `
  SELECT fr.id, fr.message, fr.createdAt, fr.senderId, fr.receiverId,
         u.id AS userId, u.fullName, u.avatarUrl
  FROM FriendRequest fr`;

const toRequestDto = (row) => ({
  id: row.id,
  message: row.message,
  createdAt: row.createdAt,
  senderId: row.senderId,
  receiverId: row.receiverId,
  user: { id: row.userId, fullName: row.fullName, avatarUrl: row.avatarUrl },
});

export const friendsRepo = {
  async listFriends(userId) {
    const result = await (await request())
      .input('me', sql.BigInt, userId)
      .query(`
        SELECT u.id, u.fullName, u.avatarUrl, u.lastActiveAt, f.createdAt AS friendsSince
        FROM Friendship f
        JOIN Users u ON u.id = CASE WHEN f.user1Id = @me THEN f.user2Id ELSE f.user1Id END
        WHERE f.user1Id = @me OR f.user2Id = @me
        ORDER BY u.fullName;
      `);
    return result.recordset;
  },

  async areFriends(a, b, tx) {
    const [user1Id, user2Id] = orderPair(a, b);
    const result = await (await request(tx))
      .input('u1', sql.BigInt, user1Id)
      .input('u2', sql.BigInt, user2Id)
      .query('SELECT 1 AS ok FROM Friendship WHERE user1Id = @u1 AND user2Id = @u2');
    return result.recordset.length > 0;
  },

  // Trong danh sách ids, những ai là bạn của userId
  async friendIdsAmong(userId, ids, tx) {
    if (ids.length === 0) return new Set();
    const result = await (await request(tx))
      .input('me', sql.BigInt, userId)
      .input('ids', sql.VarChar(sql.MAX), ids.join(','))
      .query(`
        SELECT CASE WHEN f.user1Id = @me THEN f.user2Id ELSE f.user1Id END AS id
        FROM Friendship f
        JOIN STRING_SPLIT(@ids, ',') s
          ON TRY_CAST(s.value AS BIGINT) = CASE WHEN f.user1Id = @me THEN f.user2Id ELSE f.user1Id END
        WHERE f.user1Id = @me OR f.user2Id = @me;
      `);
    return new Set(result.recordset.map((r) => r.id));
  },

  async createFriendship(a, b, tx) {
    const [user1Id, user2Id] = orderPair(a, b);
    await (await request(tx))
      .input('u1', sql.BigInt, user1Id)
      .input('u2', sql.BigInt, user2Id)
      .query(`
        IF NOT EXISTS (SELECT 1 FROM Friendship WHERE user1Id = @u1 AND user2Id = @u2)
          INSERT INTO Friendship (user1Id, user2Id) VALUES (@u1, @u2);
      `);
  },

  async deleteFriendship(a, b) {
    const [user1Id, user2Id] = orderPair(a, b);
    const result = await (await request())
      .input('u1', sql.BigInt, user1Id)
      .input('u2', sql.BigInt, user2Id)
      .query('DELETE FROM Friendship WHERE user1Id = @u1 AND user2Id = @u2');
    return result.rowsAffected[0] > 0;
  },

  async findRequestById(id) {
    const result = await (await request())
      .input('id', sql.BigInt, id)
      .query('SELECT id, senderId, receiverId, message, createdAt FROM FriendRequest WHERE id = @id');
    return result.recordset[0] ?? null;
  },

  async findRequest(senderId, receiverId) {
    const result = await (await request())
      .input('sender', sql.BigInt, senderId)
      .input('receiver', sql.BigInt, receiverId)
      .query('SELECT id, senderId, receiverId, message, createdAt FROM FriendRequest WHERE senderId = @sender AND receiverId = @receiver');
    return result.recordset[0] ?? null;
  },

  async createRequest({ senderId, receiverId, message }) {
    const result = await (await request())
      .input('sender', sql.BigInt, senderId)
      .input('receiver', sql.BigInt, receiverId)
      .input('message', sql.NVarChar(300), message ?? null)
      .query(`
        INSERT INTO FriendRequest (senderId, receiverId, message)
        OUTPUT inserted.id, inserted.senderId, inserted.receiverId, inserted.message, inserted.createdAt
        VALUES (@sender, @receiver, @message);
      `);
    return result.recordset[0];
  },

  async deleteRequest(id, tx) {
    await (await request(tx)).input('id', sql.BigInt, id).query('DELETE FROM FriendRequest WHERE id = @id');
  },

  async deleteRequestsBetween(a, b, tx) {
    await (await request(tx))
      .input('a', sql.BigInt, a)
      .input('b', sql.BigInt, b)
      .query(`
        DELETE FROM FriendRequest
        WHERE (senderId = @a AND receiverId = @b) OR (senderId = @b AND receiverId = @a);
      `);
  },

  async listReceived(userId) {
    const result = await (await request())
      .input('me', sql.BigInt, userId)
      .query(`${REQUEST_SELECT} JOIN Users u ON u.id = fr.senderId WHERE fr.receiverId = @me ORDER BY fr.createdAt DESC`);
    return result.recordset.map(toRequestDto);
  },

  async listSent(userId) {
    const result = await (await request())
      .input('me', sql.BigInt, userId)
      .query(`${REQUEST_SELECT} JOIN Users u ON u.id = fr.receiverId WHERE fr.senderId = @me ORDER BY fr.createdAt DESC`);
    return result.recordset.map(toRequestDto);
  },
};
