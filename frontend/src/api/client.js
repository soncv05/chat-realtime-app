import axios from 'axios';

// Cùng origin (Vite proxy ở dev, reverse proxy ở production) → cookie jwt tự gửi kèm
export const http = axios.create({ baseURL: '/api', withCredentials: true });

export class ApiError extends Error {
  constructor(message, { status, code, details } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let onUnauthenticated = () => {};
export const setUnauthenticatedHandler = (fn) => {
  onUnauthenticated = fn;
};

http.interceptors.response.use(
  (res) => res,
  (error) => {
    if (axios.isCancel(error)) throw error;
    const status = error.response?.status;
    const body = error.response?.data?.error;
    const message = body?.message || (status ? 'Có lỗi xảy ra, vui lòng thử lại' : 'Không kết nối được máy chủ');
    if (status === 401 && !error.config?.skipAuthRedirect) onUnauthenticated();
    throw new ApiError(message, { status, code: body?.code, details: body?.details });
  },
);

const data = (promise) => promise.then((res) => res.data);

export const api = {
  // Xác thực
  me: () => data(http.get('/auth/me', { skipAuthRedirect: true })),
  signin: (body) => data(http.post('/auth/signin', body)),
  signup: (body) => data(http.post('/auth/signup', body)),
  signout: () => data(http.post('/auth/signout')),
  updateMe: (body) => data(http.patch('/auth/me', body)),
  updateAvatar: (file) => {
    const form = new FormData();
    form.append('avatar', file);
    return data(http.put('/auth/me/avatar', form));
  },

  // Người dùng
  searchUsers: (q, signal) => data(http.get('/users/search', { params: { q }, signal })),
  user: (id) => data(http.get(`/users/${id}`)),
  block: (id) => data(http.post(`/users/${id}/block`)),
  unblock: (id) => data(http.delete(`/users/${id}/block`)),
  blocked: () => data(http.get('/users/blocked')),
  presence: (ids) => data(http.get('/presence', { params: { ids: ids.join(',') } })),

  // Bạn bè
  friends: () => data(http.get('/friends')),
  unfriend: (id) => data(http.delete(`/friends/${id}`)),
  friendRequests: () => data(http.get('/friend-requests')),
  sendFriendRequest: (userId, message) => data(http.post('/friend-requests', { userId, message })),
  acceptFriendRequest: (id) => data(http.post(`/friend-requests/${id}/accept`)),
  declineFriendRequest: (id) => data(http.post(`/friend-requests/${id}/decline`)),
  cancelFriendRequest: (id) => data(http.delete(`/friend-requests/${id}`)),

  // Hội thoại
  conversations: (params) => data(http.get('/conversations', { params })),
  conversation: (id) => data(http.get(`/conversations/${id}`)),
  unreadSummary: () => data(http.get('/conversations/unread-summary')),
  openPersonal: (userId) => data(http.post('/conversations', { type: 'personal', userId })),
  createGroup: ({ name, memberIds, avatar }) => {
    const form = new FormData();
    form.append('type', 'group');
    if (name) form.append('name', name);
    form.append('memberIds', memberIds.join(','));
    if (avatar) form.append('avatar', avatar);
    return data(http.post('/conversations', form));
  },
  updateGroup: (id, { name, avatar }) => {
    const form = new FormData();
    if (name !== undefined) form.append('name', name);
    if (avatar) form.append('avatar', avatar);
    return data(http.patch(`/conversations/${id}`, form));
  },
  addMembers: (id, userIds) => data(http.post(`/conversations/${id}/members`, { userIds })),
  removeMember: (id, userId) => data(http.delete(`/conversations/${id}/members/${userId}`)),
  setRole: (id, userId, role) => data(http.patch(`/conversations/${id}/members/${userId}`, { role })),
  leave: (id) => data(http.post(`/conversations/${id}/leave`)),
  updateSettings: (id, body) => data(http.patch(`/conversations/${id}/settings`, body)),
  markRead: (id, messageId) => data(http.post(`/conversations/${id}/read`, { messageId })),
  acceptRequest: (id) => data(http.post(`/conversations/${id}/accept`)),
  deleteConversation: (id) => data(http.delete(`/conversations/${id}`)),

  // Tin nhắn
  messages: (conversationId, params) => data(http.get(`/conversations/${conversationId}/messages`, { params })),
  sendMessage: (conversationId, body) => data(http.post(`/conversations/${conversationId}/messages`, body)),
  searchMessages: (conversationId, q) => data(http.get(`/conversations/${conversationId}/messages/search`, { params: { q } })),
  conversationAttachments: (conversationId, params) =>
    data(http.get(`/conversations/${conversationId}/attachments`, { params })),
  editMessage: (id, content) => data(http.patch(`/messages/${id}`, { content })),
  deleteMessage: (id, scope) => data(http.delete(`/messages/${id}`, { params: { scope } })),
  react: (id, emoji) => data(http.put(`/messages/${id}/reaction`, { emoji })),
  unreact: (id) => data(http.delete(`/messages/${id}/reaction`)),
  uploadAttachments: (files, onProgress) => {
    const form = new FormData();
    for (const file of files) form.append('files', file);
    return data(
      http.post('/attachments', form, {
        onUploadProgress: (e) => onProgress?.(e.total ? e.loaded / e.total : 0),
      }),
    );
  },

  // Cuộc gọi (Phase 4)
  startCall: (conversationId, mediaType) => data(http.post(`/conversations/${conversationId}/calls`, { mediaType })),
  activeCall: (conversationId) => data(http.get(`/conversations/${conversationId}/calls/active`)),
  acceptCall: (id) => data(http.post(`/calls/${id}/accept`)),
  joinCall: (id) => data(http.post(`/calls/${id}/join`)),
  declineCall: (id) => data(http.post(`/calls/${id}/decline`)),
  leaveCall: (id) => data(http.post(`/calls/${id}/leave`)),
};
