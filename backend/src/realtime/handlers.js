// Sự kiện client → server: chỉ các tín hiệu nhẹ (đang nhập, đã nhận). Mọi thao tác ghi dữ liệu khác đi qua REST.
import { conversationsRepo } from '../modules/conversations/conversations.repository.js';
import { messagesService } from '../modules/messages/messages.service.js';
import { idSchema } from '../shared/ids.js';
import { conversationRoom } from './emitter.js';

const MEMBERSHIP_CACHE_MS = 30_000;

// Cache ngắn "user X đang active trong hội thoại Y" để typing không truy vấn DB liên tục
const activeMembership = new Map();

async function isActiveMember(userId, conversationId) {
  const key = `${userId}:${conversationId}`;
  const cached = activeMembership.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.active;

  const { membership } = await conversationsRepo.getContext(conversationId, userId);
  const active = membership?.status === 'active';
  activeMembership.set(key, { active, expiresAt: Date.now() + MEMBERSHIP_CACHE_MS });
  if (activeMembership.size > 10_000) activeMembership.clear();
  return active;
}

const parseId = (value) => {
  const result = idSchema.safeParse(value);
  return result.success ? result.data : null;
};

export function registerMessageHandlers(socket) {
  const { userId } = socket.data;

  const relayTyping = (isTyping) => async (payload) => {
    const conversationId = parseId(payload?.conversationId);
    if (!conversationId) return;
    try {
      if (!(await isActiveMember(userId, conversationId))) return;
      socket.to(conversationRoom(conversationId)).emit('typing', { conversationId, userId, isTyping });
    } catch (error) {
      console.error('❌ typing:', error.message);
    }
  };

  socket.on('typing:start', relayTyping(true));
  socket.on('typing:stop', relayTyping(false));

  // Client đã nhận tin (hiển thị trạng thái "đã nhận" cho người gửi)
  socket.on('message:ack', async (payload) => {
    const conversationId = parseId(payload?.conversationId);
    const messageId = parseId(payload?.messageId);
    if (!conversationId || !messageId) return;
    try {
      await messagesService.markDelivered(userId, conversationId, messageId);
    } catch (error) {
      console.error('❌ message:ack:', error.message);
    }
  });
}
