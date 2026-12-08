// Phase 3: tin nhắn chờ, chặn người dùng, tìm kiếm tin nhắn
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import { expectNoEvent, makeFriends, newUser, openPersonal, waitFor } from './helpers.js';

const clients = [];
after(() => clients.forEach((c) => c.closeSockets()));

describe('Tin nhắn chờ', () => {
  test('người lạ nhắn → người nhận thấy ở mục chờ, người gửi không thấy đã xem/online', async () => {
    const sender = await newUser('Người lạ');
    const receiver = await newUser('Người nhận');
    clients.push(sender, receiver);

    const conv = await openPersonal(sender, receiver);
    assert.equal(conv.members.find((m) => m.id === receiver.user.id).status, 'request');

    const receiverSocket = await receiver.connect();
    const incoming = waitFor(receiverSocket, 'message:new', (m) => m.conversationId === conv.id);
    const msg = (await sender.send(conv.id, 'Chào bạn, mình hỏi chút')).data;
    await incoming;

    const inbox = (await receiver.get('/api/conversations?folder=inbox')).data.items;
    const requests = (await receiver.get('/api/conversations?folder=requests')).data.items;
    assert.ok(!inbox.some((c) => c.id === conv.id));
    assert.ok(requests.some((c) => c.id === conv.id));
    assert.equal((await receiver.get('/api/conversations/unread-summary')).data.requests, 1);

    // người nhận đọc: người gửi KHÔNG nhận conversation:read
    const senderSocket = await sender.connect();
    const noRead = expectNoEvent(senderSocket, 'conversation:read', (e) => e.conversationId === conv.id);
    await receiver.post(`/api/conversations/${conv.id}/read`, { messageId: msg.id });
    await noRead;
    const senderView = (await sender.get(`/api/conversations/${conv.id}`)).data;
    assert.equal(senderView.members.find((m) => m.id === receiver.user.id).lastReadMessageId, '0');

    // người gửi không thấy online của người nhận
    assert.deepEqual((await sender.get(`/api/presence?ids=${receiver.user.id}`)).data, []);
  });

  test('chấp nhận → hộp thư chính, có tin hệ thống; trả lời cũng là chấp nhận', async () => {
    const sender = await newUser();
    const receiver = await newUser();
    const conv = await openPersonal(sender, receiver);
    await sender.send(conv.id, 'Xin chào');

    const accepted = await receiver.post(`/api/conversations/${conv.id}/accept`);
    assert.equal(accepted.data.me.status, 'active');
    assert.ok((await receiver.get('/api/conversations?folder=inbox')).data.items.some((c) => c.id === conv.id));
    const items = (await receiver.get(`/api/conversations/${conv.id}/messages`)).data.items;
    assert.equal(items.at(-1).systemPayload.action, 'request_accepted');

    const s2 = await newUser();
    const r2 = await newUser();
    const c2 = await openPersonal(s2, r2);
    await s2.send(c2.id, 'Hi');
    const reply = await r2.send(c2.id, 'Chào bạn');
    assert.equal(reply.status, 201);
    assert.equal((await r2.get(`/api/conversations/${c2.id}`)).data.me.status, 'active');
  });

  test('kết bạn xong → tin nhắn chờ tự chuyển vào hộp thư', async () => {
    const sender = await newUser();
    const receiver = await newUser();
    const conv = await openPersonal(sender, receiver);
    await sender.send(conv.id, 'Kết bạn nhé');
    await makeFriends(sender, receiver);
    assert.equal((await receiver.get(`/api/conversations/${conv.id}`)).data.me.status, 'active');
  });

  test('xóa tin nhắn chờ: biến mất, nhắn tiếp thì hiện lại', async () => {
    const sender = await newUser();
    const receiver = await newUser();
    const conv = await openPersonal(sender, receiver);
    await sender.send(conv.id, 'Spam 1');
    await receiver.del(`/api/conversations/${conv.id}`);
    assert.ok(!(await receiver.get('/api/conversations?folder=requests')).data.items.some((c) => c.id === conv.id));
    await sender.send(conv.id, 'Spam 2');
    assert.ok((await receiver.get('/api/conversations?folder=requests')).data.items.some((c) => c.id === conv.id));
  });
});

describe('Chặn người dùng', () => {
  test('chặn: không nhắn tin, không kết bạn, không tìm thấy nhau; bỏ chặn thì bình thường', async () => {
    const a = await newUser('Người chặn');
    const b = await newUser('Bị chặn');
    clients.push(a, b);
    await makeFriends(a, b);
    const conv = await openPersonal(a, b);
    await b.send(conv.id, 'Trước khi bị chặn');

    const bSocket = await b.connect();
    const refresh = waitFor(bSocket, 'conversation:refresh', (e) => e.conversationId === conv.id);
    assert.equal((await a.post(`/api/users/${b.user.id}/block`)).status, 200);
    await refresh;

    assert.equal((await b.send(conv.id, 'Bạn ơi')).data.error.code, 'BLOCKED');
    assert.equal((await a.send(conv.id, 'Mình chặn rồi')).data.error.code, 'BLOCKED');

    const viewA = (await a.get(`/api/conversations/${conv.id}`)).data;
    const viewB = (await b.get(`/api/conversations/${conv.id}`)).data;
    assert.deepEqual(viewA.block, { byMe: true, byThem: false });
    assert.deepEqual(viewB.block, { byMe: false, byThem: true });

    const search = (await b.get('/api/users/search?q=' + encodeURIComponent('Người chặn'))).data;
    assert.ok(!search.some((u) => u.id === a.user.id));
    assert.equal((await b.get(`/api/users/${a.user.id}`)).status, 404);

    const blockedList = (await a.get('/api/users/blocked')).data;
    assert.deepEqual(blockedList.map((u) => u.id), [b.user.id]);

    const stranger = await newUser();
    await a.post(`/api/users/${stranger.user.id}/block`);
    const req = await stranger.post('/api/friend-requests', { userId: a.user.id });
    assert.equal(req.data.error.code, 'USER_UNAVAILABLE');
    const open = await stranger.post('/api/conversations', { type: 'personal', userId: a.user.id });
    assert.equal(open.data.error.code, 'USER_UNAVAILABLE');

    assert.equal((await a.del(`/api/users/${b.user.id}/block`)).status, 200);
    assert.equal((await b.send(conv.id, 'Hết bị chặn')).status, 201);
  });
});

describe('Tìm kiếm tin nhắn', () => {
  test('không phân biệt dấu, bỏ qua tin đã thu hồi', async () => {
    const a = await newUser();
    const b = await newUser();
    await makeFriends(a, b);
    const conv = await openPersonal(a, b);
    await a.send(conv.id, 'Hẹn gặp ở quán cà phê Trung Nguyên');
    await b.send(conv.id, 'Ok quán cà phê nhé');
    const removed = (await a.send(conv.id, 'cà phê sữa đá')).data;
    await a.del(`/api/messages/${removed.id}?scope=everyone`);
    await a.send(conv.id, 'Không liên quan');

    const res = await b.get(`/api/conversations/${conv.id}/messages/search?q=${encodeURIComponent('ca phe')}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.data.items.map((m) => m.content), ['Ok quán cà phê nhé', 'Hẹn gặp ở quán cà phê Trung Nguyên']);

    const outsider = await newUser();
    assert.equal((await outsider.get(`/api/conversations/${conv.id}/messages/search?q=ca`)).status, 404);
  });
});
