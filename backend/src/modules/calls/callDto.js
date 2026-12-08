import { callsRepo } from './calls.repository.js';

export const ACTIVE_CALL_STATUSES = ['ringing', 'ongoing'];

export const toCallDto = (call, participants) => ({
  id: call.id,
  conversationId: call.conversationId,
  initiatorId: call.initiatorId,
  mediaType: call.mediaType,
  status: call.status,
  createdAt: call.createdAt,
  startedAt: call.startedAt,
  endedAt: call.endedAt,
  participants: participants
    .filter((p) => String(p.callId) === String(call.id))
    .map((p) => ({ userId: p.userId, fullName: p.fullName, avatarUrl: p.avatarUrl ?? null, status: p.status, joinedAt: p.joinedAt })),
});

export async function loadCallDto(callId) {
  const call = await callsRepo.findById(callId);
  if (!call) return null;
  return toCallDto(call, await callsRepo.participants([callId]));
}

// Cuộc gọi đang diễn ra của nhiều hội thoại (để hiện banner "Tham gia")
export async function activeCallsByConversation(conversationIds) {
  const active = await callsRepo.activeIdsForConversations(conversationIds);
  const result = new Map();
  for (const { id, conversationId } of active) {
    const dto = await loadCallDto(id);
    if (dto) result.set(String(conversationId), dto);
  }
  return result;
}
