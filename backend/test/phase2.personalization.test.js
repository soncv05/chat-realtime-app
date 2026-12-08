// Phase 2: sửa / thu hồi / gỡ tin, tắt thông báo, lưu trữ, xóa hội thoại phía mình
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { makeFriends, newUser, openPersonal, pngForm, waitFor } from './helpers.js';

const clients = [];
after(() => clients.forEach((c) => c.closeSockets()));

let a, b, conv;
before(async () => {
  a = await newUser('An');
  b = await newUser('Bình');
  clients.push(a, b);
  await makeFriends(a, b);
  conv = await openPersonal(a, b);
});

describe('Sửa tin nhắn', () => {
  test('người gửi sửa được, phát message:updated; người khác không sửa được', async () => {
    const msg = (await a.send(conv.id, 'Hẹn 8h nhé')).data;
    const bSocket = await b.connect();
    const updated = waitFor(bSocket, 'message:updated', (e) => e.id === msg.id);
    const edit = await a.patch(`/api/messages/${msg.id}`, { content: 'Hẹn 9h nhé' });
    assert.equal(edit.status, 200);
    assert.ok(edit.data.editedAt);
    assert.equal((await updated).content, 'Hẹn 9h nhé');

    const denied = await b.patch(`/api/messages/${msg.id}`, { content: 'hack' });
    assert.equal(denied.data.error.code, 'NOT_SENDER');

    const list = (await b.get('/api/conversations')).data.items.find((c) => c.id === conv.id);
    assert.equal(list.lastMessage.content, 'Hẹn 9h nhé');
    assert.ok(list.lastMessage.editedAt);
  });
});

describe('Thu hồi và gỡ', () => {
  test('thu hồi với mọi người: xóa nội dung + file, phát realtime', async () => {
    const file = (await a.upload('POST', '/api/attachments', pngForm())).data[0];
    const msg = (await a.send(conv.id, 'Ảnh lỡ tay', { attachmentIds: [file.id] })).data;
    await b.put(`/api/messages/${msg.id}/reaction`, { emoji: '😮' });

    const bSocket = await b.connect();
    const updated = waitFor(bSocket, 'message:updated', (e) => e.id === msg.id && e.deletedAt);
    const denied = await b.del(`/api/messages/${msg.id}?scope=everyone`);
    assert.equal(denied.data.error.code, 'NOT_SENDER');

    assert.equal((await a.del(`/api/messages/${msg.id}?scope=everyone`)).status, 200);
    await updated;

    const page = (await b.get(`/api/conversations/${conv.id}/messages?around=${msg.id}&limit=1`)).data;
    const gone = page.items.find((m) => m.id === msg.id);
    assert.equal(gone.content, null);
    assert.ok(gone.deletedAt);
    assert.deepEqual(gone.attachments, []);
    assert.deepEqual(gone.reactions, []);
    assert.equal((await b.get(file.url)).status, 404, 'file bị xóa');

    // tin đã thu hồi không bị tính chưa đọc, không reply được
    const reply = await b.send(conv.id, 'reply', { replyToMessageId: msg.id });
    assert.equal(reply.data.error.code, 'INVALID_REPLY');
  });

  test('gỡ phía tôi: chỉ ẩn với tôi, đồng bộ các tab của tôi', async () => {
    const msg = (await b.send(conv.id, 'Tin sẽ bị gỡ phía An')).data;
    const aSocket = await a.connect();
    const hidden = waitFor(aSocket, 'message:hidden', (e) => e.id === msg.id);
    assert.equal((await a.del(`/api/messages/${msg.id}?scope=me`)).status, 200);
    await hidden;

    const aItems = (await a.get(`/api/conversations/${conv.id}/messages`)).data.items;
    assert.ok(!aItems.some((m) => m.id === msg.id));
    const bItems = (await b.get(`/api/conversations/${conv.id}/messages`)).data.items;
    assert.ok(bItems.some((m) => m.id === msg.id));
  });
});

describe('Cài đặt hội thoại', () => {
  test('tắt thông báo đồng bộ giữa các tab', async () => {
    const aSocket = await a.connect();
    const until = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const event = waitFor(aSocket, 'conversation:settings', (e) => e.conversationId === conv.id);
    const res = await a.patch(`/api/conversations/${conv.id}/settings`, { mutedUntil: until });
    assert.equal(new Date(res.data.mutedUntil).toISOString(), until);
    assert.equal(new Date((await event).mutedUntil).toISOString(), until);

    await a.patch(`/api/conversations/${conv.id}/settings`, { mutedUntil: null });
    assert.equal((await a.get(`/api/conversations/${conv.id}`)).data.me.mutedUntil, null);
  });

  test('lưu trữ: chuyển sang thư mục archived; có tin mới thì tự về hộp thư', async () => {
    await a.patch(`/api/conversations/${conv.id}/settings`, { archived: true });
    let inbox = (await a.get('/api/conversations?folder=inbox')).data.items;
    let archived = (await a.get('/api/conversations?folder=archived')).data.items;
    assert.ok(!inbox.some((c) => c.id === conv.id));
    assert.ok(archived.some((c) => c.id === conv.id));

    await b.send(conv.id, 'Có ai không?');
    inbox = (await a.get('/api/conversations?folder=inbox')).data.items;
    archived = (await a.get('/api/conversations?folder=archived')).data.items;
    assert.ok(inbox.some((c) => c.id === conv.id));
    assert.ok(!archived.some((c) => c.id === conv.id));
  });

  test('xóa hội thoại phía tôi: biến mất, lịch sử trống; tin mới thì hiện lại', async () => {
    const [x, y] = [await newUser(), await newUser()];
    clients.push(x);
    await makeFriends(x, y);
    const c = await openPersonal(x, y);
    await y.send(c.id, 'Tin cũ 1');
    await y.send(c.id, 'Tin cũ 2');

    const xSocket = await x.connect();
    const removed = waitFor(xSocket, 'conversation:removed', (e) => e.conversationId === c.id);
    assert.equal((await x.del(`/api/conversations/${c.id}`)).status, 200);
    assert.equal((await removed).reason, 'deleted');
    assert.ok(!(await x.get('/api/conversations')).data.items.some((i) => i.id === c.id));
    assert.equal((await x.get(`/api/conversations/${c.id}/messages`)).data.items.length, 0);

    // phía y vẫn còn nguyên
    assert.equal((await y.get(`/api/conversations/${c.id}/messages`)).data.items.length, 2);

    await y.send(c.id, 'Tin mới');
    const item = (await x.get('/api/conversations')).data.items.find((i) => i.id === c.id);
    assert.equal(item.lastMessage.content, 'Tin mới');
    assert.equal(item.unreadCount, 1);
    assert.deepEqual((await x.get(`/api/conversations/${c.id}/messages`)).data.items.map((m) => m.content), ['Tin mới']);
  });
});
