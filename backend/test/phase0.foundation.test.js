// Phase 0: nền tảng — xác thực, socket có JWT, tìm kiếm, bạn bè, presence nhiều tab
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import { io } from 'socket.io-client';
import { BASE, Client, login, makeFriends, newUser, sleep, uniqueEmail, waitFor } from './helpers.js';

const cleanup = [];
after(() => cleanup.forEach((c) => c.closeSockets()));

describe('Xác thực', () => {
  test('đăng ký, đăng nhập, /me, đăng xuất', async () => {
    const client = new Client();
    const email = uniqueEmail('auth');
    const signup = await client.post('/api/auth/signup', { fullName: '  Trần   Văn  A ', email: email.toUpperCase(), password: 'secret123' });
    assert.equal(signup.status, 201);
    assert.equal(signup.data.fullName, 'Trần Văn A', 'họ tên được chuẩn hóa khoảng trắng');
    assert.equal(signup.data.email, email, 'email được chuyển về chữ thường');
    assert.equal(typeof signup.data.id, 'string', 'id là chuỗi');
    assert.ok(!('hashedPassword' in signup.data));

    const me = await client.get('/api/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.data.id, signup.data.id);

    await client.post('/api/auth/signout');
    assert.equal((await client.get('/api/auth/me')).status, 401);

    const relogin = await client.post('/api/auth/signin', { email, password: 'secret123' });
    assert.equal(relogin.status, 200);
  });

  test('lỗi validate có mã và thông điệp tiếng Việt', async () => {
    const client = new Client();
    const res = await client.post('/api/auth/signup', { fullName: 'A', email: 'sai-email', password: '1' });
    assert.equal(res.status, 400);
    assert.equal(res.data.error.code, 'VALIDATION_ERROR');
    assert.match(res.data.error.message, /ít nhất|không hợp lệ/);
  });

  test('email trùng → 409, sai mật khẩu → 400, chưa đăng nhập → 401', async () => {
    const a = await newUser();
    const dup = await new Client().post('/api/auth/signup', { fullName: 'Người B', email: a.user.email, password: 'secret123' });
    assert.equal(dup.status, 409);
    assert.equal(dup.data.error.code, 'EMAIL_TAKEN');

    const wrong = await new Client().post('/api/auth/signin', { email: a.user.email, password: 'wrongpass' });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.data.error.code, 'INVALID_CREDENTIALS');

    const anon = await new Client().get('/api/conversations');
    assert.equal(anon.status, 401);
    assert.equal(anon.data.error.code, 'UNAUTHENTICATED');
  });

  test('đổi họ tên và ảnh đại diện; file không phải ảnh bị từ chối', async () => {
    const a = await newUser();
    const renamed = await a.patch('/api/auth/me', { fullName: 'Tên Mới' });
    assert.equal(renamed.data.fullName, 'Tên Mới');

    const { PNG_1X1 } = await import('./helpers.js');
    const form = new FormData();
    form.append('avatar', new Blob([PNG_1X1], { type: 'image/png' }), 'x.html');
    const avatar = await a.upload('PUT', '/api/auth/me/avatar', form);
    assert.equal(avatar.status, 200, JSON.stringify(avatar.data));
    assert.match(avatar.data.avatarUrl, /^\/api\/files\/avatars\/\d{4}-\d{2}\/[0-9a-f-]+\.png$/, 'đuôi theo MIME, không theo tên gốc');
    const file = await a.get(avatar.data.avatarUrl);
    assert.equal(file.status, 200);
    assert.equal(file.headers.get('content-type'), 'image/png');
    assert.equal(file.headers.get('x-content-type-options'), 'nosniff');

    const fake = new FormData();
    fake.append('avatar', new Blob(['<script>alert(1)</script>'], { type: 'image/png' }), 'evil.png');
    const rejected = await a.upload('PUT', '/api/auth/me/avatar', fake);
    assert.equal(rejected.status, 400);
    assert.equal(rejected.data.error.code, 'INVALID_IMAGE');
  });
});

describe('Socket.IO', () => {
  test('từ chối kết nối không có cookie hợp lệ', async () => {
    const socket = io(BASE, { transports: ['websocket'], forceNew: true, reconnection: false });
    const error = await new Promise((resolve) => socket.once('connect_error', resolve));
    assert.equal(error.message, 'UNAUTHENTICATED');
    socket.disconnect();

    const forged = io(BASE, { transports: ['websocket'], forceNew: true, reconnection: false, query: { userId: '1' } });
    const error2 = await new Promise((resolve) => forged.once('connect_error', resolve));
    assert.equal(error2.message, 'UNAUTHENTICATED', 'không còn tin userId tự khai qua query');
    forged.disconnect();
  });

  test('kết nối bằng cookie nhận session:ready', async () => {
    const a = await newUser();
    cleanup.push(a);
    const socket = await a.connect();
    assert.ok(socket.connected);
  });
});

describe('Tìm kiếm người dùng', () => {
  test('tìm không dấu ra tên có dấu, không trả về chính mình', async () => {
    const son = await login('son@sonchat.dev');
    const res = await son.get('/api/users/search?q=' + encodeURIComponent('tran duc'));
    assert.equal(res.status, 200);
    assert.ok(res.data.some((u) => u.fullName === 'Trần Đức Minh'), JSON.stringify(res.data));
    assert.equal(res.data.find((u) => u.fullName === 'Trần Đức Minh').relationship, 'friend');

    const self = await son.get('/api/users/search?q=' + encodeURIComponent('Chu Văn Sơn'));
    assert.ok(!self.data.some((u) => u.id === son.user.id));
  });

  test('ký tự đặc biệt của LIKE được escape', async () => {
    const son = await login('son@sonchat.dev');
    const res = await son.get('/api/users/search?q=' + encodeURIComponent('%'));
    assert.equal(res.status, 200);
    assert.equal(res.data.length, 0);
  });
});

describe('Bạn bè', () => {
  test('gửi → nhận realtime → chấp nhận → là bạn bè', async () => {
    const a = await newUser('Người A');
    const b = await newUser('Người B');
    cleanup.push(a, b);
    const bSocket = await b.connect();

    const changed = waitFor(bSocket, 'friends:changed');
    const sent = await a.post('/api/friend-requests', { userId: b.user.id, message: 'Kết bạn nhé' });
    assert.equal(sent.status, 201);
    await changed;

    const dup = await a.post('/api/friend-requests', { userId: b.user.id });
    assert.equal(dup.data.error.code, 'REQUEST_EXISTS');

    const received = (await b.get('/api/friend-requests')).data.received;
    assert.equal(received[0].user.id, a.user.id);
    assert.equal(received[0].message, 'Kết bạn nhé');

    // Người khác không chấp nhận hộ được
    const intruder = await newUser();
    assert.equal((await intruder.post(`/api/friend-requests/${received[0].id}/accept`)).status, 404);

    assert.equal((await b.post(`/api/friend-requests/${received[0].id}/accept`)).status, 200);
    const friends = (await a.get('/api/friends')).data;
    assert.ok(friends.some((f) => f.id === b.user.id));
    assert.equal((await b.get('/api/friend-requests')).data.received.length, 0);
  });

  test('hai bên cùng gửi lời mời → tự động thành bạn bè', async () => {
    const a = await newUser();
    const b = await newUser();
    await a.post('/api/friend-requests', { userId: b.user.id });
    const res = await b.post('/api/friend-requests', { userId: a.user.id });
    assert.equal(res.data.status, 'accepted');
    assert.ok((await b.get('/api/friends')).data.some((f) => f.id === a.user.id));
  });

  test('id khác số chữ số ("3" và "10+") vẫn kết bạn được (lỗi so sánh chuỗi cũ)', async () => {
    const minh = await login('minh@sonchat.dev'); // id 1 chữ số trong dữ liệu mẫu
    let other = await newUser();
    while (other.user.id.length < 2) other = await newUser();
    assert.ok(minh.user.id.length < other.user.id.length);

    const sent = await other.post('/api/friend-requests', { userId: minh.user.id });
    const accepted = await minh.post(`/api/friend-requests/${sent.data.request.id}/accept`);
    assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
    await minh.del(`/api/friends/${other.user.id}`);
  });

  test('từ chối, hủy lời mời và hủy kết bạn', async () => {
    const a = await newUser();
    const b = await newUser();
    const sent = await a.post('/api/friend-requests', { userId: b.user.id });
    assert.equal((await b.post(`/api/friend-requests/${sent.data.request.id}/decline`)).status, 200);

    const again = await a.post('/api/friend-requests', { userId: b.user.id });
    assert.equal((await a.del(`/api/friend-requests/${again.data.request.id}`)).status, 200);
    assert.equal((await b.get('/api/friend-requests')).data.received.length, 0);

    await makeFriends(a, b);
    assert.equal((await a.del(`/api/friends/${b.user.id}`)).status, 200);
    assert.equal((await b.get('/api/friends')).data.length, 0);
  });
});

describe('Presence', () => {
  test('nhiều tab: chỉ offline khi tab cuối đóng (sau thời gian chờ)', async () => {
    const a = await newUser();
    const b = await newUser();
    cleanup.push(a, b);
    await makeFriends(a, b);
    const bSocket = await b.connect();

    const online = waitFor(bSocket, 'presence:update', (p) => p.userId === a.user.id && p.online);
    const tab1 = await a.connect();
    await online;
    const tab2 = await a.connect();

    const presence = (await b.get(`/api/presence?ids=${a.user.id}`)).data;
    assert.deepEqual(presence.map((p) => [p.userId, p.online]), [[a.user.id, true]]);

    tab1.disconnect();
    await sleep(500);
    assert.equal((await b.get(`/api/presence?ids=${a.user.id}`)).data[0].online, true, 'còn tab 2 vẫn online');

    const offline = waitFor(bSocket, 'presence:update', (p) => p.userId === a.user.id && !p.online, 15000);
    tab2.disconnect();
    const event = await offline;
    assert.ok(event.lastActiveAt);
  });

  test('người lạ không xem được trạng thái online', async () => {
    const a = await newUser();
    const stranger = await newUser();
    const res = await stranger.get(`/api/presence?ids=${a.user.id}`);
    assert.deepEqual(res.data, []);
  });
});
