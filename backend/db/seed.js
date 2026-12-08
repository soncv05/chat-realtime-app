// Dữ liệu mẫu cho môi trường dev. Chỉ chạy khi bảng Users còn trống.
// Mọi tài khoản dùng mật khẩu: 123456
import bcrypt from 'bcryptjs';
import sql from 'mssql';
import { dbConfig } from './config.js';

const PASSWORD = '123456';

const USERS = [
  ['son', 'Chu Văn Sơn'],
  ['lan', 'Nguyễn Thị Lan'],
  ['minh', 'Trần Đức Minh'],
  ['ha', 'Phạm Thu Hà'],
  ['tuan', 'Lê Anh Tuấn'],
  ['mai', 'Vũ Ngọc Mai'],
  ['quan', 'Đỗ Hồng Quân'],
];

const FRIENDS = [
  ['son', 'lan'], ['son', 'minh'], ['son', 'ha'], ['son', 'quan'],
  ['lan', 'minh'], ['lan', 'ha'], ['minh', 'ha'], ['ha', 'tuan'],
];

let pool;
const ids = {};

const q = (inputs, text) => {
  const req = pool.request();
  for (const [name, type, value] of inputs) req.input(name, type, value);
  return req.query(text);
};

async function insertUsers() {
  const hash = await bcrypt.hash(PASSWORD, 10);
  for (const [key, fullName] of USERS) {
    const r = await q(
      [['fullName', sql.NVarChar(60), fullName], ['email', sql.NVarChar(120), `${key}@sonchat.dev`], ['hash', sql.NVarChar(100), hash]],
      `INSERT INTO Users (fullName, email, hashedPassword, lastActiveAt)
       OUTPUT inserted.id VALUES (@fullName, @email, @hash, DATEADD(minute, -ABS(CHECKSUM(NEWID())) % 300, SYSUTCDATETIME()))`,
    );
    ids[key] = r.recordset[0].id;
  }
}

async function insertFriends() {
  for (const [a, b] of FRIENDS) {
    const [u1, u2] = [BigInt(ids[a]), BigInt(ids[b])].sort((x, y) => (x < y ? -1 : 1)).map(String);
    await q([['u1', sql.BigInt, u1], ['u2', sql.BigInt, u2]], 'INSERT INTO Friendship (user1Id, user2Id) VALUES (@u1, @u2)');
  }
  await q(
    [['s', sql.BigInt, ids.tuan], ['r', sql.BigInt, ids.son], ['m', sql.NVarChar(300), 'Chào Sơn, mình là bạn của Hà. Kết bạn nhé!']],
    'INSERT INTO FriendRequest (senderId, receiverId, message) VALUES (@s, @r, @m)',
  );
}

async function conversation({ type, name = null, creator, personalWith }) {
  let personalKey = null;
  if (personalWith) {
    personalKey = [BigInt(ids[creator]), BigInt(ids[personalWith])].sort((x, y) => (x < y ? -1 : 1)).join(':');
  }
  const r = await q(
    [['type', sql.VarChar(10), type], ['name', sql.NVarChar(100), name], ['creator', sql.BigInt, ids[creator]], ['key', sql.VarChar(41), personalKey]],
    `INSERT INTO Conversation (type, name, creatorId, personalKey, createdAt)
     OUTPUT inserted.id VALUES (@type, @name, @creator, @key, DATEADD(day, -3, SYSUTCDATETIME()))`,
  );
  return r.recordset[0].id;
}

async function member(conversationId, key, { role = 'member', status = 'active', archived = false } = {}) {
  await q(
    [['c', sql.BigInt, conversationId], ['u', sql.BigInt, ids[key]], ['role', sql.VarChar(10), role], ['status', sql.VarChar(10), status], ['archived', sql.Bit, archived]],
    `INSERT INTO ConversationMember (conversationId, userId, role, status, joinedAt, archivedAt)
     VALUES (@c, @u, @role, @status, DATEADD(day, -3, SYSUTCDATETIME()), CASE WHEN @archived = 1 THEN SYSUTCDATETIME() END)`,
  );
}

// Thêm tin nhắn cách đây `minutesAgo` phút; cập nhật tin cuối của hội thoại
async function message(conversationId, senderKey, content, minutesAgo, { system, replyTo } = {}) {
  const r = await q(
    [
      ['c', sql.BigInt, conversationId],
      ['s', sql.BigInt, ids[senderKey]],
      ['type', sql.VarChar(10), system ? 'system' : 'text'],
      ['content', sql.NVarChar(sql.MAX), system ? null : content],
      ['payload', sql.NVarChar(sql.MAX), system ? JSON.stringify(system) : null],
      ['reply', sql.BigInt, replyTo ?? null],
      ['ago', sql.Int, minutesAgo],
    ],
    `INSERT INTO Message (conversationId, senderId, clientMessageId, type, content, systemPayload, replyToMessageId, createdAt)
     OUTPUT inserted.id
     VALUES (@c, @s, CASE WHEN @type = 'system' THEN NULL ELSE NEWID() END, @type, @content, @payload, @reply,
             DATEADD(minute, -@ago, SYSUTCDATETIME()));`,
  );
  const id = r.recordset[0].id;
  await q(
    [['c', sql.BigInt, conversationId], ['m', sql.BigInt, id]],
    `UPDATE Conversation SET lastMessageId = @m, lastMessageAt = (SELECT createdAt FROM Message WHERE id = @m) WHERE id = @c`,
  );
  return id;
}

async function readUpTo(conversationId, key, messageId) {
  await q(
    [['c', sql.BigInt, conversationId], ['u', sql.BigInt, ids[key]], ['m', sql.BigInt, messageId]],
    'UPDATE ConversationMember SET lastReadMessageId = @m, lastDeliveredMessageId = @m WHERE conversationId = @c AND userId = @u',
  );
}

async function react(messageId, key, emoji) {
  await q(
    [['m', sql.BigInt, messageId], ['u', sql.BigInt, ids[key]], ['e', sql.NVarChar(16), emoji]],
    'INSERT INTO MessageReaction (messageId, userId, emoji) VALUES (@m, @u, @e)',
  );
}

async function insertConversations() {
  // Sơn – Lan: đã đọc hết, có reply và reaction
  const sl = await conversation({ type: 'personal', creator: 'son', personalWith: 'lan' });
  await member(sl, 'son');
  await member(sl, 'lan');
  await message(sl, 'lan', 'Sơn ơi, cuối tuần này đi cà phê không? ☕', 180);
  await message(sl, 'son', 'Đi chứ! Chỗ quen ở Hoàn Kiếm nhé', 175);
  await message(sl, 'lan', 'Ok luôn. 9h sáng thứ 7 được không?', 170);
  const m4 = await message(sl, 'son', 'Được, hẹn bạn 9h nha 👍', 168);
  await react(m4, 'lan', '❤️');
  await message(sl, 'lan', 'À mà bản thiết kế SonChat xong chưa?', 60);
  const m6 = await message(sl, 'son', 'Xong rồi, đang code giao diện mới, đẹp lắm 😎', 55);
  await message(sl, 'lan', 'Hóng quá! Gửi mình xem với', 50, { replyTo: m6 });
  const m8 = await message(sl, 'son', 'Tối nay mình gửi bản demo nhé', 45);
  await readUpTo(sl, 'son', m8);
  await readUpTo(sl, 'lan', m8);

  // Sơn – Minh: Sơn còn 2 tin chưa đọc
  const sm = await conversation({ type: 'personal', creator: 'minh', personalWith: 'son' });
  await member(sm, 'minh');
  await member(sm, 'son');
  const n1 = await message(sm, 'son', 'Minh ơi, review giúp mình pull request với', 300);
  await readUpTo(sm, 'son', n1);
  await message(sm, 'minh', 'Ok để mình xem', 20);
  const n3 = await message(sm, 'minh', 'Code sạch đấy, merge được rồi 🚀', 8);
  await readUpTo(sm, 'minh', n3);

  // Nhóm: Sơn là admin
  const g = await conversation({ type: 'group', name: 'Team SonChat 🚀', creator: 'son' });
  await member(g, 'son', { role: 'admin' });
  await member(g, 'lan');
  await member(g, 'minh');
  await member(g, 'ha');
  await message(g, 'son', null, 600, { system: { action: 'group_created', actorId: ids.son, name: 'Team SonChat 🚀' } });
  await message(g, 'son', 'Chào cả nhà, nhóm để bàn về SonChat nhé!', 590);
  await message(g, 'ha', 'Hello mọi người 👋', 585);
  const g4 = await message(g, 'minh', 'Backend mình lo phần realtime', 120);
  await react(g4, 'son', '👍');
  await react(g4, 'lan', '👍');
  const g5 = await message(g, 'lan', 'Mình làm phần giao diện', 100);
  await message(g, 'ha', 'Mình viết test nha', 30);
  await readUpTo(g, 'son', g5);
  await readUpTo(g, 'lan', g5);
  await readUpTo(g, 'minh', g5);

  // Mai (chưa là bạn) nhắn cho Sơn → tin nhắn chờ
  const mr = await conversation({ type: 'personal', creator: 'mai', personalWith: 'son' });
  await member(mr, 'mai');
  await member(mr, 'son', { status: 'request' });
  await message(mr, 'mai', 'Chào anh, em thấy anh làm app chat hay quá', 40);
  const r2 = await message(mr, 'mai', 'Em hỏi chút về SonChat được không ạ?', 39);
  await readUpTo(mr, 'mai', r2);

  // Sơn – Quân: đã lưu trữ
  const sq = await conversation({ type: 'personal', creator: 'quan', personalWith: 'son' });
  await member(sq, 'quan');
  await member(sq, 'son', { archived: true });
  await message(sq, 'quan', 'Cảm ơn Sơn đã giúp hôm trước nhé', 4000);
  const q2 = await message(sq, 'son', 'Không có gì đâu 😄', 3990);
  await readUpTo(sq, 'son', q2);
  await readUpTo(sq, 'quan', q2);
}

async function seed() {
  pool = await new sql.ConnectionPool(dbConfig).connect();
  try {
    const { recordset } = await pool.request().query('SELECT COUNT(*) AS n FROM Users');
    if (recordset[0].n > 0) {
      console.log('ℹ️  Database đã có dữ liệu, bỏ qua seed');
      return;
    }
    await insertUsers();
    await insertFriends();
    await insertConversations();
    console.log(`✅ Đã tạo dữ liệu mẫu: ${USERS.length} tài khoản (mật khẩu ${PASSWORD}), ví dụ son@sonchat.dev`);
  } finally {
    await pool.close();
  }
}

seed().catch((error) => {
  console.error('❌ Seed thất bại:', error.message);
  process.exit(1);
});
