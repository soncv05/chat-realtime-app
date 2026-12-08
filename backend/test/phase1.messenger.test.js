// Phase 1: lõi Messenger + thêm thành viên / rời nhóm
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import {
  createGroup, expectNoEvent, makeFriends, newUser, openPersonal, pngForm, waitFor,
} from './helpers.js';

const clients = [];
after(() => clients.forEach((c) => c.closeSockets()));

async function friendsPair() {
  const a = await newUser('An');
  const b = await newUser('Bình');
  clients.push(a, b);
  await makeFriends(a, b);
  return [a, b];
}

describe('Chat 1-1', () => {
  let a, b, conv;
  before(async () => {
    [a, b] = await friendsPair();
    conv = await openPersonal(a, b);
  });

  test('mở chat 1-1 hai lần trả về cùng một hội thoại, cả hai active', async () => {
    const again = await openPersonal(b, a);
    assert.equal(again.id, conv.id);
    assert.equal(conv.type, 'personal');
    assert.deepEqual(conv.members.map((m) => m.status).sort(), ['active', 'active']);
    // chưa có tin → chưa hiện trong danh sách
    const list = (await b.get('/api/conversations')).data.items;
    assert.ok(!list.some((c) => c.id === conv.id));
  });

  test('gửi tin: realtime tới người nhận và tab khác của người gửi; gửi lại cùng clientMessageId không tạo trùng', async () => {
    const bSocket = await b.connect();
    const aTab2 = await a.connect();
    const clientMessageId = randomUUID();

    const toB = waitFor(bSocket, 'message:new', (m) => m.clientMessageId === clientMessageId);
    const toA2 = waitFor(aTab2, 'message:new', (m) => m.clientMessageId === clientMessageId);
    const first = await a.post(`/api/conversations/${conv.id}/messages`, { clientMessageId, content: '  Xin chào 👋  ' });
    assert.equal(first.status, 201);
    assert.equal(first.data.content, 'Xin chào 👋', 'nội dung được trim');
    assert.equal(first.data.clientMessageId, clientMessageId, 'clientMessageId viết thường như client gửi');
    assert.equal((await toB).id, first.data.id);
    assert.equal((await toA2).id, first.data.id);

    const retry = await a.post(`/api/conversations/${conv.id}/messages`, { clientMessageId, content: 'Xin chào 👋' });
    assert.equal(retry.status, 200);
    assert.equal(retry.data.id, first.data.id);
    const page = (await b.get(`/api/conversations/${conv.id}/messages`)).data;
    assert.equal(page.items.filter((m) => m.clientMessageId === clientMessageId).length, 1);
  });

  test('tin trống bị từ chối', async () => {
    const res = await a.send(conv.id, '   ');
    assert.equal(res.status, 400);
    assert.equal(res.data.error.code, 'EMPTY_MESSAGE');
  });

  test('danh sách hội thoại: tin cuối, số chưa đọc; đã xem phát realtime và reset unread', async () => {
    const m1 = (await a.send(conv.id, 'Tin 1')).data;
    const m2 = (await a.send(conv.id, 'Tin 2')).data;

    const listB = (await b.get('/api/conversations')).data.items;
    const item = listB.find((c) => c.id === conv.id);
    assert.equal(item.lastMessage.id, m2.id);
    assert.equal(item.unreadCount, 3);
    assert.equal(item.lastMessage.senderName, 'An');

    const aSocket = await a.connect();
    const readEvent = waitFor(aSocket, 'conversation:read', (e) => e.userId === b.user.id);
    const read = await b.post(`/api/conversations/${conv.id}/read`, { messageId: m2.id });
    assert.equal(read.data.lastReadMessageId, m2.id);
    assert.equal((await readEvent).lastReadMessageId, m2.id);

    const after = (await b.get(`/api/conversations/${conv.id}`)).data;
    assert.equal(after.unreadCount, 0);
    assert.equal(after.members.find((m) => m.id === b.user.id).lastReadMessageId, m2.id);

    // con trỏ chỉ tăng, không lùi
    await b.post(`/api/conversations/${conv.id}/read`, { messageId: m1.id });
    assert.equal((await b.get(`/api/conversations/${conv.id}`)).data.me.lastReadMessageId, m2.id);

    // id vượt quá tin cuối bị từ chối
    const bogus = await b.post(`/api/conversations/${conv.id}/read`, { messageId: '999999999' });
    assert.equal(bogus.status, 400);
  });

  test('đã nhận: client ack qua socket → người gửi nhận conversation:delivered', async () => {
    const bSocket = b.sockets[0];
    const aSocket = await a.connect();
    const msg = (await a.send(conv.id, 'Có nhận được không?')).data;
    const delivered = waitFor(aSocket, 'conversation:delivered', (e) => e.userId === b.user.id && e.lastDeliveredMessageId === msg.id);
    bSocket.emit('message:ack', { conversationId: conv.id, messageId: msg.id });
    await delivered;
  });

  test('đang nhập chuyển tới người kia, người ngoài không giả mạo được', async () => {
    const aSocket = await a.connect();
    const bSocket = b.sockets[0];
    const typing = waitFor(aSocket, 'typing', (e) => e.userId === b.user.id && e.isTyping);
    bSocket.emit('typing:start', { conversationId: conv.id });
    assert.equal((await typing).conversationId, conv.id);

    const outsider = await newUser();
    clients.push(outsider);
    const outsiderSocket = await outsider.connect();
    const noTyping = expectNoEvent(aSocket, 'typing', (e) => e.userId === outsider.user.id);
    outsiderSocket.emit('typing:start', { conversationId: conv.id });
    await noTyping;
  });

  test('trả lời tin nhắn kèm trích dẫn', async () => {
    const original = (await b.send(conv.id, 'Câu hỏi gốc')).data;
    const reply = await a.send(conv.id, 'Câu trả lời', { replyToMessageId: original.id });
    assert.equal(reply.status, 201);
    assert.equal(reply.data.replyTo.id, original.id);
    assert.equal(reply.data.replyTo.content, 'Câu hỏi gốc');
    assert.equal(reply.data.replyTo.senderName, 'Bình');

    const other = await newUser();
    const [x, y] = [other, await newUser()];
    await makeFriends(x, y);
    const foreign = await openPersonal(x, y);
    const foreignMsg = (await x.send(foreign.id, 'tin ở hội thoại khác')).data;
    const bad = await a.send(conv.id, 'reply sai', { replyToMessageId: foreignMsg.id });
    assert.equal(bad.data.error.code, 'INVALID_REPLY');
  });

  test('cảm xúc: thả, đổi, bỏ — phát realtime', async () => {
    const msg = (await a.send(conv.id, 'Thả tim đi')).data;
    const aSocket = await a.connect();

    const r1 = waitFor(aSocket, 'message:reaction', (e) => e.messageId === msg.id && e.emoji === '❤️');
    assert.equal((await b.put(`/api/messages/${msg.id}/reaction`, { emoji: '❤️' })).status, 200);
    await r1;
    await b.put(`/api/messages/${msg.id}/reaction`, { emoji: '😆' });
    let page = (await a.get(`/api/conversations/${conv.id}/messages?around=${msg.id}&limit=3`)).data;
    assert.deepEqual(page.items.find((m) => m.id === msg.id).reactions, [{ userId: b.user.id, emoji: '😆' }]);

    const r2 = waitFor(aSocket, 'message:reaction', (e) => e.messageId === msg.id && e.emoji === null);
    await b.del(`/api/messages/${msg.id}/reaction`);
    await r2;
    page = (await a.get(`/api/conversations/${conv.id}/messages?around=${msg.id}&limit=3`)).data;
    assert.deepEqual(page.items.find((m) => m.id === msg.id).reactions, []);

    assert.equal((await b.put(`/api/messages/${msg.id}/reaction`, { emoji: 'abc' })).status, 400);
  });

  test('phân trang before / after / around', async () => {
    const [x, y] = await friendsPair();
    const c = await openPersonal(x, y);
    const sent = [];
    for (let i = 1; i <= 12; i++) sent.push((await x.send(c.id, `Tin số ${i}`)).data);

    const latest = (await y.get(`/api/conversations/${c.id}/messages?limit=5`)).data;
    assert.deepEqual(latest.items.map((m) => m.content), ['Tin số 8', 'Tin số 9', 'Tin số 10', 'Tin số 11', 'Tin số 12']);
    assert.equal(latest.hasMoreBefore, true);

    const older = (await y.get(`/api/conversations/${c.id}/messages?limit=5&before=${latest.items[0].id}`)).data;
    assert.deepEqual(older.items.map((m) => m.content), ['Tin số 3', 'Tin số 4', 'Tin số 5', 'Tin số 6', 'Tin số 7']);

    const newer = (await y.get(`/api/conversations/${c.id}/messages?limit=5&after=${sent[9].id}`)).data;
    assert.deepEqual(newer.items.map((m) => m.content), ['Tin số 11', 'Tin số 12']);
    assert.equal(newer.hasMoreAfter, false);

    const around = (await y.get(`/api/conversations/${c.id}/messages?limit=4&around=${sent[5].id}`)).data;
    assert.deepEqual(around.items.map((m) => m.content), ['Tin số 4', 'Tin số 5', 'Tin số 6', 'Tin số 7']);
  });
});

describe('File đính kèm', () => {
  test('upload nhiều ảnh → gửi → thành viên xem được, người ngoài thì không', async () => {
    const [a, b] = await friendsPair();
    const conv = await openPersonal(a, b);

    const uploaded = await a.upload('POST', '/api/attachments', pngForm('files', 'ảnh đẹp.png', 2));
    assert.equal(uploaded.status, 201, JSON.stringify(uploaded.data));
    assert.equal(uploaded.data.length, 2);
    assert.equal(uploaded.data[0].kind, 'image');
    assert.equal(uploaded.data[0].width, 1);
    assert.equal(uploaded.data[0].name, 'ảnh đẹp.png', 'tên file tiếng Việt giữ nguyên');

    // chưa gửi: chỉ người upload xem được
    assert.equal((await b.get(uploaded.data[0].url)).status, 404);
    assert.equal((await a.get(uploaded.data[0].url)).status, 200);

    const sent = await a.send(conv.id, null, { attachmentIds: uploaded.data.map((x) => x.id) });
    assert.equal(sent.status, 201, JSON.stringify(sent.data));
    assert.equal(sent.data.type, 'media');
    assert.equal(sent.data.attachments.length, 2);

    const file = await b.get(sent.data.attachments[0].url);
    assert.equal(file.status, 200);
    assert.equal(file.headers.get('content-type'), 'image/png');

    const outsider = await newUser();
    assert.equal((await outsider.get(sent.data.attachments[0].url)).status, 404);

    // không gắn lại file đã gửi vào tin khác
    const reuse = await a.send(conv.id, 'gửi lại', { attachmentIds: [uploaded.data[0].id] });
    assert.equal(reuse.data.error.code, 'INVALID_ATTACHMENTS');

    // không dùng file của người khác
    const bFile = (await b.upload('POST', '/api/attachments', pngForm())).data[0];
    const steal = await a.send(conv.id, 'lấy file', { attachmentIds: [bFile.id] });
    assert.equal(steal.data.error.code, 'INVALID_ATTACHMENTS');

    const gallery = (await b.get(`/api/conversations/${conv.id}/attachments?kind=media`)).data;
    assert.equal(gallery.items.length, 2);
  });

  test('file HTML luôn tải về dạng octet-stream (không chạy được script)', async () => {
    const [a, b] = await friendsPair();
    const conv = await openPersonal(a, b);
    const form = new FormData();
    form.append('files', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'trang.html');
    const uploaded = (await a.upload('POST', '/api/attachments', form)).data[0];
    assert.equal(uploaded.kind, 'file');
    const sent = await a.send(conv.id, null, { attachmentIds: [uploaded.id] });
    assert.equal(sent.data.type, 'file');
    const file = await b.get(uploaded.url);
    assert.equal(file.headers.get('content-type'), 'application/octet-stream');
    assert.match(file.headers.get('content-disposition'), /^attachment;/);
    assert.match(file.headers.get('content-security-policy'), /sandbox/);
  });
});

describe('Nhóm: tạo, thêm thành viên, rời nhóm', () => {
  test('tạo nhóm cần ít nhất 2 người bạn; chỉ thêm được bạn bè', async () => {
    const owner = await newUser('Chủ nhóm');
    const f1 = await newUser('Bạn 1');
    const stranger = await newUser('Người lạ');
    await makeFriends(owner, f1);

    const tooSmall = await owner.post('/api/conversations', { type: 'group', name: 'X', memberIds: [f1.user.id] });
    assert.equal(tooSmall.data.error.code, 'GROUP_TOO_SMALL');

    const notFriend = await owner.post('/api/conversations', { type: 'group', name: 'X', memberIds: [f1.user.id, stranger.user.id] });
    assert.equal(notFriend.data.error.code, 'NOT_FRIEND');
  });

  test('luồng đầy đủ: tạo → thêm → đổi tên (mọi thành viên) → rời nhóm (tự chuyển admin)', async () => {
    const owner = await newUser('Chủ nhóm');
    const m1 = await newUser('Thành viên 1');
    const m2 = await newUser('Thành viên 2');
    const m3 = await newUser('Thành viên 3');
    clients.push(owner, m1, m2, m3);
    await makeFriends(owner, m1);
    await makeFriends(owner, m2);
    await makeFriends(m1, m3);

    const m1Socket = await m1.connect();
    const created = waitFor(m1Socket, 'conversation:new');
    const group = await createGroup(owner, [m1, m2], 'Nhóm học tập');
    assert.equal((await created).conversationId, group.id);
    assert.equal(group.me.role, 'admin');
    assert.equal(group.lastMessage.systemPayload.action, 'group_created');

    // m1 (không phải admin) thêm bạn của mình là m3
    const m3Socket = await m3.connect();
    const m3New = waitFor(m3Socket, 'conversation:new', (e) => e.conversationId === group.id);
    const ownerSocket = await owner.connect();
    const addedMsg = waitFor(ownerSocket, 'message:new', (m) => m.systemPayload?.action === 'member_added');
    const added = await m1.post(`/api/conversations/${group.id}/members`, { userIds: [m3.user.id] });
    assert.equal(added.status, 200, JSON.stringify(added.data));
    await m3New;
    assert.deepEqual((await addedMsg).systemPayload.targetIds, [m3.user.id]);

    // m3 đã ở trong room: nhận tin mới ngay
    const toM3 = waitFor(m3Socket, 'message:new', (m) => m.content === 'Chào m3');
    await owner.send(group.id, 'Chào m3');
    await toM3;
    // người mới thấy lịch sử nhưng không bị tính chưa đọc các tin cũ
    const m3View = (await m3.get(`/api/conversations/${group.id}`)).data;
    assert.equal(m3View.unreadCount, 1);
    const history = (await m3.get(`/api/conversations/${group.id}/messages`)).data.items;
    assert.ok(history.some((m) => m.systemPayload?.action === 'group_created'));

    // owner không thể thêm người không phải bạn của mình
    const notFriend = await owner.post(`/api/conversations/${group.id}/members`, { userIds: [(await newUser()).user.id] });
    assert.equal(notFriend.data.error.code, 'NOT_FRIEND');

    // thành viên thường đổi tên nhóm
    const renamedEvent = waitFor(ownerSocket, 'conversation:updated', (e) => e.name === 'Nhóm học tập 2026');
    const renamed = await m2.patch(`/api/conversations/${group.id}`, { name: 'Nhóm học tập 2026' });
    assert.equal(renamed.data.name, 'Nhóm học tập 2026');
    await renamedEvent;

    // owner (admin duy nhất) rời nhóm → m1 (tham gia sớm nhất) thành admin
    const removedForOwner = waitFor(ownerSocket, 'conversation:removed', (e) => e.conversationId === group.id);
    const roleMsg = waitFor(m1Socket, 'message:new', (m) => m.systemPayload?.action === 'role_changed');
    assert.equal((await owner.post(`/api/conversations/${group.id}/leave`)).status, 200);
    assert.equal((await removedForOwner).reason, 'left');
    assert.equal((await roleMsg).systemPayload.targetId, m1.user.id);

    const view = (await m1.get(`/api/conversations/${group.id}`)).data;
    assert.equal(view.me.role, 'admin');
    assert.ok(!view.members.some((m) => m.id === owner.user.id));

    // người đã rời không đọc/gửi được, không còn nhận tin
    assert.equal((await owner.get(`/api/conversations/${group.id}/messages`)).status, 404);
    assert.equal((await owner.send(group.id, 'còn ai không')).status, 404);
    const silent = expectNoEvent(ownerSocket, 'message:new', (m) => m.conversationId === group.id);
    await m1.send(group.id, 'owner đã rời');
    await silent;
  });

  test('admin xóa thành viên; thành viên thường không xóa được; không hạ admin cuối', async () => {
    const owner = await newUser();
    const m1 = await newUser();
    const m2 = await newUser();
    clients.push(owner, m1, m2);
    await makeFriends(owner, m1);
    await makeFriends(owner, m2);
    const group = await createGroup(owner, [m1, m2]);

    const denied = await m1.del(`/api/conversations/${group.id}/members/${m2.user.id}`);
    assert.equal(denied.data.error.code, 'NOT_ADMIN');

    const lastAdmin = await owner.patch(`/api/conversations/${group.id}/members/${owner.user.id}`, { role: 'member' });
    assert.equal(lastAdmin.data.error.code, 'LAST_ADMIN');

    const m2Socket = await m2.connect();
    const removed = waitFor(m2Socket, 'conversation:removed', (e) => e.conversationId === group.id);
    assert.equal((await owner.del(`/api/conversations/${group.id}/members/${m2.user.id}`)).status, 200);
    assert.equal((await removed).reason, 'removed');
    assert.equal((await m2.get(`/api/conversations/${group.id}`)).status, 404);

    // thêm lại được
    const readd = await owner.post(`/api/conversations/${group.id}/members`, { userIds: [m2.user.id] });
    assert.equal(readd.status, 200);
    assert.equal((await m2.get(`/api/conversations/${group.id}`)).status, 200);

    // thăng cấp m1 làm admin rồi m1 hạ owner
    await owner.patch(`/api/conversations/${group.id}/members/${m1.user.id}`, { role: 'admin' });
    const demote = await m1.patch(`/api/conversations/${group.id}/members/${owner.user.id}`, { role: 'member' });
    assert.equal(demote.data.members.find((m) => m.id === owner.user.id).role, 'member');
  });
});
