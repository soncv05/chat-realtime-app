import { create } from 'zustand';
import { api } from '../api/client.js';
import { registerReset } from './reset.js';

// ---- Trạng thái online ----
export const usePresence = create((set) => ({
  byUser: {},

  async fetch(ids) {
    const unique = [...new Set(ids.map(String))];
    for (let i = 0; i < unique.length; i += 200) {
      try {
        const rows = await api.presence(unique.slice(i, i + 200));
        set((s) => {
          const byUser = { ...s.byUser };
          for (const r of rows) byUser[r.userId] = { online: r.online, lastActiveAt: r.lastActiveAt };
          return { byUser };
        });
      } catch {
        /* presence không quan trọng, bỏ qua */
      }
    }
  },

  apply({ userId, online, lastActiveAt }) {
    set((s) => ({ byUser: { ...s.byUser, [userId]: { online, lastActiveAt } } }));
  },
}));

// ---- Đang nhập ----
const TYPING_TTL = 6000;

export const useTyping = create((set) => ({
  byConversation: {},

  set(conversationId, userId, isTyping) {
    set((s) => {
      const current = { ...(s.byConversation[conversationId] ?? {}) };
      if (isTyping) current[userId] = Date.now() + TYPING_TTL;
      else delete current[userId];
      return { byConversation: { ...s.byConversation, [conversationId]: current } };
    });
  },

  // Xóa các chỉ báo đã hết hạn (gọi định kỳ)
  prune() {
    const now = Date.now();
    set((s) => {
      let changed = false;
      const byConversation = {};
      for (const [cid, users] of Object.entries(s.byConversation)) {
        const alive = Object.fromEntries(Object.entries(users).filter(([, exp]) => exp > now));
        if (Object.keys(alive).length !== Object.keys(users).length) changed = true;
        byConversation[cid] = alive;
      }
      return changed ? { byConversation } : {};
    });
  },
}));

// ---- Bạn bè & lời mời ----
export const usePeople = create((set, get) => ({
  friends: [],
  friendsLoaded: false,
  requests: { received: [], sent: [] },
  requestsLoaded: false,

  async loadFriends() {
    const friends = await api.friends();
    set({ friends, friendsLoaded: true });
  },

  async loadRequests() {
    const requests = await api.friendRequests();
    set({ requests, requestsLoaded: true });
  },

  // friends:changed từ server
  async refresh() {
    await Promise.all([
      get().friendsLoaded ? get().loadFriends() : null,
      get().loadRequests(),
    ]).catch(() => {});
  },
}));

// ---- Giao diện (theme, bảng thông tin) ----
const readTheme = () => {
  try {
    return localStorage.getItem('sonchat-theme') || 'system';
  } catch {
    return 'system';
  }
};

export const applyTheme = (preference) => {
  const dark =
    preference === 'dark' || (preference === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
};

export const useUi = create((set) => ({
  theme: readTheme(),
  // Màn hình rộng: bảng thông tin nằm cạnh khung chat nên mở sẵn; màn hẹp nó che khung chat nên đóng
  infoOpen: typeof window !== 'undefined' && window.innerWidth >= 1240,
  // Hội thoại đang được xem ở cuối danh sách (tab hiển thị) → tin mới không tính là chưa đọc
  viewingId: null,
  setViewing: (viewingId) => set({ viewingId }),

  setTheme(theme) {
    try {
      localStorage.setItem('sonchat-theme', theme);
    } catch {
      /* chế độ riêng tư: chỉ áp dụng cho phiên hiện tại */
    }
    applyTheme(theme);
    set({ theme });
  },

  toggleInfo: () => set((s) => ({ infoOpen: !s.infoOpen })),
  setInfoOpen: (infoOpen) => set({ infoOpen }),
}));

registerReset(() => {
  usePresence.setState({ byUser: {} });
  useTyping.setState({ byConversation: {} });
  usePeople.setState({ friends: [], friendsLoaded: false, requests: { received: [], sent: [] }, requestsLoaded: false });
});
