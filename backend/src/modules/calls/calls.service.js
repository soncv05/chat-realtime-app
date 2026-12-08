// Máy trạng thái cuộc gọi (docs/MESSENGER_DESIGN.md mục 6.4). Âm thanh/video đi qua LiveKit;
// server chỉ quản lý ai được gọi, đổ chuông, nhận/từ chối/hết giờ, kết thúc và ghi lịch sử.
import { randomUUID } from 'node:crypto';
import { isUniqueViolation, withTransaction } from '../../db/pool.js';
import { emitter } from '../../realtime/emitter.js';
import { AppError, conflict, forbidden, notFound } from '../../shared/errors.js';
import { sameId } from '../../shared/ids.js';
import { conversationsRepo } from '../conversations/conversations.repository.js';
import { conversationHooks } from '../conversations/conversations.service.js';
import { requireMembership } from '../conversations/membership.js';
import { emitNewMessages, insertSystemMessage } from '../messages/messageEvents.js';
import { usersHooks } from '../users/users.service.js';
import { usersRepo } from '../users/users.repository.js';
import { ACTIVE_CALL_STATUSES, loadCallDto } from './callDto.js';
import { callsRepo } from './calls.repository.js';
import { livekit } from './livekit.js';

const RING_TIMEOUT_MS = Number(process.env.CALL_RING_TIMEOUT_MS) || 45_000;
const ringTimers = new Map();

const callEnded = () => new AppError(410, 'CALL_ENDED', 'Cuộc gọi đã kết thúc');

function clearRingTimer(callId) {
  clearTimeout(ringTimers.get(String(callId)));
  ringTimers.delete(String(callId));
}

// Hết giờ đổ chuông: người chưa trả lời thành "nhỡ", rồi đánh giá lại cuộc gọi
function startRingTimer(callId) {
  clearRingTimer(callId);
  const timer = setTimeout(async () => {
    ringTimers.delete(String(callId));
    try {
      await callsRepo.expireInvites(callId);
      await evaluate(callId);
    } catch (error) {
      console.error('❌ ring timeout:', error.message);
    }
  }, RING_TIMEOUT_MS);
  timer.unref?.();
  ringTimers.set(String(callId), timer);
}

async function broadcast(callId) {
  const dto = await loadCallDto(callId);
  if (dto) emitter.toConversation(dto.conversationId, 'call:updated', dto);
  return dto;
}

// Kết thúc cuộc gọi đúng một lần + tạo tin hệ thống lịch sử cuộc gọi
async function finish(callId, status) {
  const call = await callsRepo.findById(callId);
  if (!call || !ACTIVE_CALL_STATUSES.includes(call.status)) return;

  const messageId = await withTransaction(async (tx) => {
    if (!(await callsRepo.finish(callId, status, tx))) return null;
    const ended = await callsRepo.findById(callId, tx);
    const payload = ended.startedAt
      ? {
          action: 'call_ended',
          callId,
          mediaType: call.mediaType,
          durationSec: Math.max(0, Math.round((new Date(ended.endedAt) - new Date(ended.startedAt)) / 1000)),
        }
      : { action: 'call_missed', callId, mediaType: call.mediaType, reason: status };
    return insertSystemMessage(tx, call.conversationId, call.initiatorId, payload);
  });

  clearRingTimer(callId);
  if (!messageId) return;
  await broadcast(callId);
  await emitNewMessages([messageId]);
  livekit.deleteRoom(call.roomName);
}

// Quyết định trạng thái tiếp theo dựa trên số người đã vào / còn đang được mời
async function evaluate(callId) {
  const call = await callsRepo.findById(callId);
  if (!call || !ACTIVE_CALL_STATUSES.includes(call.status)) return null;
  const participants = await callsRepo.participants([callId]);
  const joined = participants.filter((p) => p.status === 'joined').length;
  const invited = participants.filter((p) => p.status === 'invited').length;
  const personal = call.conversationType === 'personal';

  if (call.status === 'ringing') {
    if (joined >= 2) {
      await callsRepo.markStarted(callId);
      return broadcast(callId);
    }
    if (joined === 0) return finish(callId, 'cancelled');
    if (invited === 0) {
      const declined = participants.some((p) => p.status === 'declined');
      return finish(callId, personal && declined ? 'declined' : 'missed');
    }
    return broadcast(callId);
  }

  // ongoing: 1-1 kết thúc khi còn dưới 2 người; nhóm kết thúc khi không còn ai
  if (personal ? joined < 2 : joined === 0) return finish(callId, 'ended');
  return broadcast(callId);
}

async function requireActiveCall(user, callId) {
  const call = await callsRepo.findById(callId);
  if (!call) throw notFound('CALL_NOT_FOUND', 'Không tìm thấy cuộc gọi');
  await requireMembership(call.conversationId, user.id);
  if (!ACTIVE_CALL_STATUSES.includes(call.status)) throw callEnded();
  return call;
}

const credentialsFor = async (user, call) => ({
  call: await loadCallDto(call.id),
  token: await livekit.tokenFor(user, call.roomName),
  livekitUrl: livekit.publicUrl,
});

export const callsService = {
  async start(user, conversationId, mediaType) {
    if (!livekit.enabled) throw new AppError(503, 'CALLS_UNAVAILABLE', 'Tính năng gọi chưa được cấu hình trên máy chủ');
    const { conversation } = await requireMembership(conversationId, user.id);
    const others = (await conversationsRepo.memberIds(conversationId, ['active', 'request'])).filter(
      (m) => !sameId(m.userId, user.id),
    );

    if (conversation.type === 'personal') {
      const peer = others[0];
      if (!peer || peer.status !== 'active') {
        throw forbidden('CALL_NOT_ALLOWED', 'Chỉ gọi được khi người kia đã chấp nhận tin nhắn của bạn');
      }
      if (await usersRepo.isBlockedEitherWay(user.id, peer.userId)) throw forbidden('BLOCKED', 'Bạn không thể gọi cho người này');
    }

    // Hội thoại đã có cuộc gọi → tham gia cuộc gọi đó
    const existing = await callsRepo.activeForConversation(conversationId);
    if (existing) return this.join(user, existing.id);

    if (await callsRepo.busyCallOf(user.id)) throw conflict('BUSY_SELF', 'Bạn đang ở trong một cuộc gọi khác');

    const invitees = others.filter((m) => m.status === 'active').map((m) => String(m.userId));
    const busy = new Set();
    for (const id of invitees) if (await callsRepo.busyCallOf(id)) busy.add(id);

    const roomName = `call-${randomUUID()}`;
    let callId;
    try {
      callId = await withTransaction(async (tx) => {
        const id = await callsRepo.create({ conversationId, initiatorId: user.id, mediaType, roomName }, tx);
        await callsRepo.setParticipant(id, user.id, 'joined', tx);
        for (const inviteeId of invitees) {
          await callsRepo.setParticipant(id, inviteeId, busy.has(inviteeId) ? 'missed' : 'invited', tx);
        }
        return id;
      });
    } catch (error) {
      // Hai người bấm gọi cùng lúc: chỉ một cuộc gọi được tạo, người còn lại tham gia
      if (!isUniqueViolation(error)) throw error;
      const raced = await callsRepo.activeForConversation(conversationId);
      if (!raced) throw error;
      return this.join(user, raced.id);
    }

    const ringing = invitees.filter((id) => !busy.has(id));
    if (ringing.length === 0) {
      await finish(callId, 'missed');
      throw conflict(
        'CALLEE_BUSY',
        conversation.type === 'personal' ? 'Người nhận đang bận trong một cuộc gọi khác' : 'Mọi người đều đang bận',
      );
    }

    await livekit.createRoom(roomName);
    startRingTimer(callId);
    const dto = await broadcast(callId);
    emitter.toUsers(ringing, 'call:incoming', {
      call: dto,
      conversationId,
      caller: { id: user.id, fullName: user.fullName, avatarUrl: user.avatarUrl ?? null },
    });
    return { call: dto, token: await livekit.tokenFor(user, roomName), livekitUrl: livekit.publicUrl };
  },

  // Nhận cuộc gọi đến hoặc tham gia cuộc gọi nhóm đang diễn ra
  async join(user, callId) {
    const call = await requireActiveCall(user, callId);
    const busy = await callsRepo.busyCallOf(user.id);
    if (busy && !sameId(busy, callId)) throw conflict('BUSY_SELF', 'Bạn đang ở trong một cuộc gọi khác');

    await callsRepo.setParticipant(callId, user.id, 'joined');
    await evaluate(callId);
    emitter.toUser(user.id, 'call:handled_elsewhere', { callId, action: 'accepted' });
    return credentialsFor(user, call);
  },

  async decline(user, callId) {
    const call = await requireActiveCall(user, callId);
    const participant = await callsRepo.getParticipant(callId, user.id);
    if (participant?.status === 'invited') {
      await callsRepo.setParticipant(callId, user.id, 'declined');
      await evaluate(call.id);
    }
    emitter.toUser(user.id, 'call:handled_elsewhere', { callId, action: 'declined' });
    return { ok: true };
  },

  async leave(user, callId) {
    const call = await callsRepo.findById(callId);
    if (!call) throw notFound('CALL_NOT_FOUND', 'Không tìm thấy cuộc gọi');
    const participant = await callsRepo.getParticipant(callId, user.id);
    if (!participant || !ACTIVE_CALL_STATUSES.includes(call.status)) return { ok: true };

    if (participant.status === 'joined') await callsRepo.setParticipant(callId, user.id, 'left');
    else if (participant.status === 'invited') await callsRepo.setParticipant(callId, user.id, 'declined');
    livekit.removeParticipant(call.roomName, user.id);
    await evaluate(callId);
    return { ok: true };
  },

  async active(user, conversationId) {
    await requireMembership(conversationId, user.id, ['active', 'request']);
    const call = await callsRepo.activeForConversation(conversationId);
    return { call: call ? await loadCallDto(call.id) : null };
  },

  // Webhook từ LiveKit: đối soát khi client mất mạng / đóng tab mà không gọi API rời cuộc gọi
  async handleWebhook(event) {
    const roomName = event.room?.name;
    if (!roomName?.startsWith('call-')) return;
    const call = await callsRepo.findByRoomName(roomName);
    if (!call || !ACTIVE_CALL_STATUSES.includes(call.status)) return;

    const userId = event.participant?.identity;
    if (event.event === 'participant_joined' && userId) {
      const participant = await callsRepo.getParticipant(call.id, userId);
      if (participant && participant.status !== 'joined') {
        await callsRepo.setParticipant(call.id, userId, 'joined');
        await evaluate(call.id);
      }
    } else if (event.event === 'participant_left' && userId) {
      const participant = await callsRepo.getParticipant(call.id, userId);
      if (participant?.status === 'joined') {
        await callsRepo.setParticipant(call.id, userId, 'left');
        await evaluate(call.id);
      }
    } else if (event.event === 'room_finished') {
      const participants = await callsRepo.participants([call.id]);
      for (const p of participants.filter((x) => x.status === 'joined')) await callsRepo.setParticipant(call.id, p.userId, 'left');
      await evaluate(call.id);
    }
  },

  // Khởi động lại server: dọn các cuộc gọi dở dang (timer đổ chuông nằm trong bộ nhớ đã mất)
  async reconcile() {
    for (const call of await callsRepo.listUnfinished()) {
      if (call.status === 'ringing') {
        await callsRepo.expireInvites(call.id);
        await finish(call.id, 'missed');
      } else if (!(await livekit.countParticipants(call.roomName))) {
        await finish(call.id, 'ended');
      }
    }
  },
};

// Gắn vào các sự kiện của module khác (gọi từ server.js sau khi mọi module đã nạp)
export function registerCallHooks() {
  // Rời / bị xóa khỏi nhóm khi đang gọi → rời cuộc gọi, bị kick khỏi room
  conversationHooks.afterMemberGone = async (conversationId, userId) => {
    const call = await callsRepo.activeForConversation(conversationId);
    if (!call) return;
    const participant = await callsRepo.getParticipant(call.id, userId);
    if (!participant) return;
    if (participant.status === 'joined') {
      await callsRepo.setParticipant(call.id, userId, 'left');
      const full = await callsRepo.findById(call.id);
      livekit.removeParticipant(full.roomName, userId);
    } else if (participant.status === 'invited') {
      await callsRepo.setParticipant(call.id, userId, 'missed');
    }
    await evaluate(call.id);
  };

  // Chặn nhau khi đang gọi 1-1 → kết thúc cuộc gọi
  usersHooks.afterBlock = async (blockerId, blockedId, conversationId) => {
    if (!conversationId) return;
    const call = await callsRepo.activeForConversation(conversationId);
    if (call) await finish(call.id, call.status === 'ringing' ? 'cancelled' : 'ended');
  };
}
