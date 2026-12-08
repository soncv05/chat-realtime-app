import { notFound } from '../../shared/errors.js';
import { conversationsRepo } from './conversations.repository.js';

// Lấy hội thoại + membership; không phải thành viên (đúng trạng thái) thì 404 để không lộ hội thoại tồn tại
export async function requireMembership(conversationId, userId, statuses = ['active'], tx) {
  const context = await conversationsRepo.getContext(conversationId, userId, tx);
  if (!context.conversation || !context.membership || !statuses.includes(context.membership.status)) {
    throw notFound('CONVERSATION_NOT_FOUND', 'Không tìm thấy cuộc trò chuyện');
  }
  return context;
}
