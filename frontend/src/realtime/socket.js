import { io } from 'socket.io-client';
import toast from 'react-hot-toast';
import { conversationPath, conversationTitle, isMuted, messagePreview } from '../lib/conversation.js';
import { sameId } from '../lib/ids.js';
import { showNotification } from '../lib/notify.js';
import { useAuth } from '../stores/authStore.js';
import { useCalls } from '../stores/callStore.js';
import { useConversations } from '../stores/conversationsStore.js';
import { useMessages } from '../stores/messagesStore.js';
import { usePeople, usePresence, useTyping } from '../stores/miscStores.js';

let socket = null;
let readyOnce = false;
let navigateFn = () => {};
const listeners = new Set();

export const getSocket = () => socket;
export const setNavigator = (fn) => {
  navigateFn = fn;
};

// Cho các module khác (cuộc gọi) đăng ký thêm handler
export const onSocket = (event, handler) => {
  const entry = [event, handler];
  listeners.add(entry);
  socket?.on(event, handler);
  return () => {
    listeners.delete(entry);
    socket?.off(event, handler);
  };
};

export function emit(event, payload) {
  if (socket?.connected) socket.emit(event, payload);
}

// Kết nối lại: đồng bộ những gì có thể đã lỡ
async function resync() {
  const conversations = useConversations.getState();
  await conversations.refreshLoaded();
  const { threads } = useMessages.getState();
  await Promise.all(Object.keys(threads).map((id) => useMessages.getState().syncAfter(id)));
  const memberIds = Object.values(useConversations.getState().byId).flatMap((c) => c.members.map((m) => m.id));
  usePresence.getState().fetch(memberIds);
  usePeople.getState().refresh();
}

function notifyIncoming(message) {
  const conversation = useConversations.getState().byId[message.conversationId];
  if (!conversation || conversation.me?.status === 'request' || isMuted(conversation)) return;
  const me = useAuth.getState().user?.id;
  const title = conversationTitle(conversation, me);
  showNotification({
    title: conversation.type === 'group' ? `${message.sender.fullName} · ${title}` : title,
    body: messagePreview(message, conversation, me),
    tag: `conv-${message.conversationId}`,
    onClick: () => navigateFn(conversationPath(conversation)),
  });
}

function bind(s) {
  s.on('session:ready', () => {
    if (readyOnce) resync();
    readyOnce = true;
  });

  s.on('connect_error', (error) => {
    if (error.message === 'UNAUTHENTICATED') useAuth.getState().expire();
  });

  s.on('message:new', (message) => {
    const me = useAuth.getState().user?.id;
    useMessages.getState().addIncoming(message);
    useConversations.getState().applyNewMessage(message);
    if (!sameId(message.sender.id, me)) {
      useTyping.getState().set(message.conversationId, message.sender.id, false);
      s.emit('message:ack', { conversationId: message.conversationId, messageId: message.id });
      notifyIncoming(message);
    }
  });

  s.on('message:updated', (update) => {
    useMessages.getState().applyUpdate(update);
    useConversations.getState().applyMessageUpdate(update);
  });

  s.on('message:hidden', ({ id, conversationId }) => {
    useMessages.getState().hide(conversationId, id);
    const c = useConversations.getState().byId[conversationId];
    if (c?.lastMessage && sameId(c.lastMessage.id, id)) useConversations.getState().fetchOne(conversationId);
  });

  s.on('message:reaction', (payload) => useMessages.getState().applyReaction(payload));

  s.on('conversation:new', ({ conversationId }) => useConversations.getState().fetchOne(conversationId));
  s.on('conversation:refresh', ({ conversationId }) => useConversations.getState().fetchOne(conversationId));
  s.on('conversation:updated', (payload) => useConversations.getState().applyUpdated(payload));
  s.on('conversation:settings', (payload) => useConversations.getState().applySettings(payload));
  s.on('conversation:read', (payload) => useConversations.getState().applyRead(payload));
  s.on('conversation:delivered', (payload) => useConversations.getState().applyDelivered(payload));

  s.on('conversation:removed', ({ conversationId, reason }) => {
    const c = useConversations.getState().byId[conversationId];
    useConversations.getState().remove(conversationId);
    useMessages.getState().drop(conversationId);
    if (reason === 'removed' && c) {
      toast(`Bạn đã bị xóa khỏi nhóm "${conversationTitle(c, useAuth.getState().user?.id)}"`, { icon: '👋' });
    }
  });

  // ---- Cuộc gọi ----
  s.on('call:incoming', (payload) => {
    useCalls.getState().addIncoming(payload);
    const conversation = useConversations.getState().byId[payload.conversationId];
    if (!conversation) useConversations.getState().fetchOne(payload.conversationId).catch(() => {});
    if (conversation && isMuted(conversation)) return;
    showNotification({
      title: `${payload.caller.fullName} đang gọi cho bạn`,
      body: payload.call.mediaType === 'video' ? 'Cuộc gọi video SonChat' : 'Cuộc gọi thoại SonChat',
      tag: `call-${payload.call.id}`,
    });
  });
  s.on('call:updated', (call) => useCalls.getState().applyUpdate(call));
  s.on('call:handled_elsewhere', (payload) => useCalls.getState().handledElsewhere(payload));

  s.on('typing', ({ conversationId, userId, isTyping }) => useTyping.getState().set(conversationId, userId, isTyping));
  s.on('presence:update', (payload) => usePresence.getState().apply(payload));
  s.on('friends:changed', () => usePeople.getState().refresh());
  s.on('me:updated', (user) => useAuth.getState().setUser(user));

  for (const [event, handler] of listeners) s.on(event, handler);
}

export function connectSocket() {
  if (socket) return socket;
  readyOnce = false;
  socket = io({ withCredentials: true, transports: ['websocket', 'polling'] });
  bind(socket);
  return socket;
}

export function disconnectSocket() {
  socket?.disconnect();
  socket = null;
  readyOnce = false;
}
