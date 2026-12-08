// Helper dùng chung: tạo tin hệ thống trong transaction, nạp message DTO, phát message:new
import { emitter } from '../../realtime/emitter.js';
import { toMessageDtos } from '../../shared/dto.js';
import { conversationsRepo } from '../conversations/conversations.repository.js';
import { messagesRepo } from './messages.repository.js';

export async function loadMessageDtos(ids) {
  const rows = await messagesRepo.findRowsByIds(ids);
  const messageIds = rows.map((r) => r.id);
  const [attachments, reactions] = await Promise.all([
    messagesRepo.attachmentsFor(messageIds),
    messagesRepo.reactionsFor(messageIds),
  ]);
  return toMessageDtos(rows, attachments, reactions);
}

// Gọi trong transaction. payload.action: member_added, member_left, group_renamed, ...
export async function insertSystemMessage(tx, conversationId, actorId, payload) {
  const id = await messagesRepo.insert({ conversationId, senderId: actorId, type: 'system', systemPayload: payload }, tx);
  await conversationsRepo.setLastMessage(conversationId, id, tx);
  await conversationsRepo.markOwnMessage(conversationId, actorId, id, tx);
  return id;
}

// Gọi sau khi commit
export async function emitNewMessages(ids) {
  if (ids.length === 0) return [];
  const dtos = await loadMessageDtos(ids);
  for (const dto of dtos) emitter.toConversation(dto.conversationId, 'message:new', dto);
  return dtos;
}
