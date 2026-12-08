// Các service phát sự kiện realtime qua đây (sau khi transaction đã commit).
// Khi chưa có Socket.IO (seed, script) mọi lệnh là no-op.
let io = null;

export const userRoom = (userId) => `user:${userId}`;
export const conversationRoom = (conversationId) => `conv:${conversationId}`;

export const setIo = (server) => {
  io = server;
};

export const emitter = {
  toUser(userId, event, payload) {
    io?.to(userRoom(userId)).emit(event, payload);
  },

  toUsers(userIds, event, payload) {
    if (!io || userIds.length === 0) return;
    io.to(userIds.map(userRoom)).emit(event, payload);
  },

  toConversation(conversationId, event, payload) {
    io?.to(conversationRoom(conversationId)).emit(event, payload);
  },

  // Server tự đưa mọi socket của các user vào/ra room hội thoại
  joinConversation(userIds, conversationId) {
    if (!io || userIds.length === 0) return;
    io.in(userIds.map(userRoom)).socketsJoin(conversationRoom(conversationId));
  },

  leaveConversation(userIds, conversationId) {
    if (!io || userIds.length === 0) return;
    io.in(userIds.map(userRoom)).socketsLeave(conversationRoom(conversationId));
  },
};
