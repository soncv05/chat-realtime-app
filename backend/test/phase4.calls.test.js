// Phase 4: máy trạng thái cuộc gọi (âm thanh/video thật được kiểm tra bằng trình duyệt)
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, describe, test } from 'node:test';
import jwt from 'jsonwebtoken';
import { BASE, createGroup, expectNoEvent, makeFriends, newUser, openPersonal, waitFor } from './helpers.js';

// Khớp với docker-compose.yml (môi trường dev)
const LIVEKIT_KEY = 'sonchat-dev';
const LIVEKIT_SECRET = 'sonchat-dev-livekit-secret-0123456789abcdef';

const clients = [];
after(() => clients.forEach((c) => c.closeSockets()));

async function pair() {
  const a = await newUser('Người gọi');
  const b = await newUser('Người nghe');
  clients.push(a, b);
  await makeFriends(a, b);
  const conv = await openPersonal(a, b);
  return { a, b, conv };
}

const lastMessage = async (client, conversationId) =>
  (await client.get(`/api/conversations/${conversationId}/messages?limit=1`)).data.items.at(-1);

describe('Gọi 1-1', () => {
  test('gọi → đổ chuông mọi thiết bị → nhận ở một tab → tab kia tắt chuông → kết thúc có lịch sử', async () => {
    const { a, b, conv } = await pair();
    const bTab1 = await b.connect();
    const bTab2 = await b.connect();
    const aSocket = await a.connect();

    const ring1 = waitFor(bTab1, 'call:incoming');
    const ring2 = waitFor(bTab2, 'call:incoming');
    const started = await a.post(`/api/conversations/${conv.id}/calls`, { mediaType: 'video' });
    assert.equal(started.status, 201, JSON.stringify(started.data));
    assert.equal(started.data.call.status, 'ringing');
    assert.equal(started.data.livekitUrl, 'ws://localhost:7880');
    const grant = jwt.decode(started.data.token);
    assert.equal(grant.sub, a.user.id);
    assert.equal(grant.video.room.startsWith('call-'), true);
    assert.equal(grant.video.roomJoin, true);

    const incoming = await ring1;
    await ring2;
    assert.equal(incoming.caller.id, a.user.id);
    assert.equal(incoming.call.mediaType, 'video');

    // hội thoại có activeCall để hiện banner
    assert.equal((await b.get(`/api/conversations/${conv.id}`)).data.activeCall.id, started.data.call.id);

    const handled = waitFor(bTab2, 'call:handled_elsewhere', (e) => e.action === 'accepted');
    const ongoing = waitFor(aSocket, 'call:updated', (c) => c.status === 'ongoing');
    const accepted = await b.post(`/api/calls/${started.data.call.id}/accept`);
    assert.equal(accepted.status, 200);
    assert.ok(accepted.data.token);
    await handled;
    assert.ok((await ongoing).startedAt);

    await new Promise((r) => setTimeout(r, 1100));
    const ended = waitFor(bTab1, 'call:updated', (c) => c.status === 'ended');
    const history = waitFor(bTab1, 'message:new', (m) => m.systemPayload?.action === 'call_ended');
    await a.post(`/api/calls/${started.data.call.id}/leave`);
    await ended;
    const msg = await history;
    assert.equal(msg.systemPayload.mediaType, 'video');
    assert.ok(msg.systemPayload.durationSec >= 1);
    assert.equal((await b.get(`/api/conversations/${conv.id}`)).data.activeCall, null);
  });

  test('từ chối → declined + cuộc gọi nhỡ; người gọi hủy → cancelled', async () => {
    const { a, b, conv } = await pair();
    const call = (await a.post(`/api/conversations/${conv.id}/calls`, { mediaType: 'audio' })).data.call;
    await b.post(`/api/calls/${call.id}/decline`);
    let msg = await lastMessage(b, conv.id);
    assert.equal(msg.systemPayload.action, 'call_missed');
    assert.equal(msg.systemPayload.reason, 'declined');

    const call2 = (await a.post(`/api/conversations/${conv.id}/calls`, { mediaType: 'audio' })).data.call;
    await a.post(`/api/calls/${call2.id}/leave`);
    msg = await lastMessage(b, conv.id);
    assert.equal(msg.systemPayload.reason, 'cancelled');
    // cuộc gọi nhỡ tính là chưa đọc với người nhận
    assert.ok((await b.get(`/api/conversations/${conv.id}`)).data.unreadCount >= 1);

    const late = await b.post(`/api/calls/${call2.id}/accept`);
    assert.equal(late.status, 410);
    assert.equal(late.data.error.code, 'CALL_ENDED');
  });

  test('người nhận đang bận → CALLEE_BUSY và có cuộc gọi nhỡ', async () => {
    const { a, b, conv } = await pair();
    const call = (await a.post(`/api/conversations/${conv.id}/calls`, { mediaType: 'audio' })).data.call;
    await b.post(`/api/calls/${call.id}/accept`);

    const c = await newUser('Người thứ ba');
    await makeFriends(c, b);
    const convCB = await openPersonal(c, b);
    const busy = await c.post(`/api/conversations/${convCB.id}/calls`, { mediaType: 'audio' });
    assert.equal(busy.status, 409);
    assert.equal(busy.data.error.code, 'CALLEE_BUSY');
    assert.equal((await lastMessage(b, convCB.id)).systemPayload.action, 'call_missed');

    const self = await b.post(`/api/conversations/${convCB.id}/calls`, { mediaType: 'audio' });
    assert.equal(self.data.error.code, 'BUSY_SELF');
    await a.post(`/api/calls/${call.id}/leave`);
  });

  test('không gọi được khi tin nhắn chưa được chấp nhận hoặc bị chặn', async () => {
    const stranger = await newUser();
    const target = await newUser();
    const conv = await openPersonal(stranger, target);
    const res = await stranger.post(`/api/conversations/${conv.id}/calls`, { mediaType: 'audio' });
    assert.equal(res.data.error.code, 'CALL_NOT_ALLOWED');

    const { a, b, conv: c2 } = await pair();
    await b.post(`/api/users/${a.user.id}/block`);
    assert.equal((await a.post(`/api/conversations/${c2.id}/calls`, { mediaType: 'audio' })).data.error.code, 'BLOCKED');
  });

  test('chặn nhau khi đang gọi → cuộc gọi kết thúc', async () => {
    const { a, b, conv } = await pair();
    const call = (await a.post(`/api/conversations/${conv.id}/calls`, { mediaType: 'audio' })).data.call;
    await b.post(`/api/calls/${call.id}/accept`);
    const aSocket = await a.connect();
    const ended = waitFor(aSocket, 'call:updated', (c) => c.id === call.id && c.status === 'ended');
    await b.post(`/api/users/${a.user.id}/block`);
    await ended;
  });
});

describe('Gọi nhóm', () => {
  test('bấm gọi khi nhóm đang gọi = tham gia; còn người là cuộc gọi còn tiếp; bị xóa khỏi nhóm thì rời cuộc gọi', async () => {
    const owner = await newUser('Chủ nhóm');
    const m1 = await newUser('Thành viên 1');
    const m2 = await newUser('Thành viên 2');
    clients.push(owner, m1, m2);
    await makeFriends(owner, m1);
    await makeFriends(owner, m2);
    const group = await createGroup(owner, [m1, m2]);

    const m2Socket = await m2.connect();
    const ring = waitFor(m2Socket, 'call:incoming');
    const started = (await owner.post(`/api/conversations/${group.id}/calls`, { mediaType: 'video' })).data;
    await ring;

    const joined = await m1.post(`/api/conversations/${group.id}/calls`, { mediaType: 'audio' });
    assert.equal(joined.data.call.id, started.call.id, 'tham gia cuộc gọi đang có, không tạo mới');
    assert.equal(joined.data.call.status, 'ongoing');

    // owner rời: nhóm vẫn còn m1 → cuộc gọi tiếp tục
    await owner.post(`/api/calls/${started.call.id}/leave`);
    assert.equal((await m2.get(`/api/conversations/${group.id}/calls/active`)).data.call.status, 'ongoing');

    // m2 (chưa trả lời) vẫn tham gia sau được
    const late = await m2.post(`/api/calls/${started.call.id}/join`);
    assert.equal(late.status, 200);

    // admin xóa m2 khỏi nhóm → m2 rời cuộc gọi
    await owner.post(`/api/conversations/${group.id}/calls`, { mediaType: 'audio' }); // owner vào lại
    await owner.del(`/api/conversations/${group.id}/members/${m2.user.id}`);
    const active = (await m1.get(`/api/conversations/${group.id}/calls/active`)).data.call;
    assert.equal(active.participants.find((p) => p.userId === m2.user.id).status, 'left');

    // tất cả rời → kết thúc
    await owner.post(`/api/calls/${started.call.id}/leave`);
    await m1.post(`/api/calls/${started.call.id}/leave`);
    assert.equal((await m1.get(`/api/conversations/${group.id}/calls/active`)).data.call, null);
    assert.equal((await lastMessage(m1, group.id)).systemPayload.action, 'call_ended');
  });
});

describe('Webhook LiveKit', () => {
  const sign = (body) =>
    jwt.sign({ sha256: createHash('sha256').update(body).digest('base64') }, LIVEKIT_SECRET, { issuer: LIVEKIT_KEY, expiresIn: 60 });

  test('chữ ký sai bị từ chối', async () => {
    const res = await fetch(`${BASE}/api/livekit/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/webhook+json', authorization: 'Bearer abc' },
      body: '{}',
    });
    assert.equal(res.status, 401);
  });

  test('participant_left (mất mạng, không gọi API) → đối soát kết thúc cuộc gọi 1-1', async () => {
    const { a, b, conv } = await pair();
    const started = (await a.post(`/api/conversations/${conv.id}/calls`, { mediaType: 'audio' })).data;
    await b.post(`/api/calls/${started.call.id}/accept`);
    const room = jwt.decode(started.token).video.room;

    const body = JSON.stringify({ event: 'participant_left', room: { name: room }, participant: { identity: b.user.id }, id: 'EV_test', createdAt: Math.floor(Date.now() / 1000) });
    const res = await fetch(`${BASE}/api/livekit/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/webhook+json', authorization: sign(body) },
      body,
    });
    assert.equal(res.status, 200, await res.text());
    assert.equal((await a.get(`/api/conversations/${conv.id}/calls/active`)).data.call, null);
    assert.equal((await lastMessage(a, conv.id)).systemPayload.action, 'call_ended');
  });

  test('sự kiện room khác (không phải cuộc gọi SonChat) bị bỏ qua', async () => {
    const { a } = await pair();
    const aSocket = await a.connect();
    const body = JSON.stringify({ event: 'room_finished', room: { name: 'other-room' } });
    const silent = expectNoEvent(aSocket, 'call:updated');
    const res = await fetch(`${BASE}/api/livekit/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/webhook+json', authorization: sign(body) },
      body,
    });
    assert.equal(res.status, 200);
    await silent;
  });
});
