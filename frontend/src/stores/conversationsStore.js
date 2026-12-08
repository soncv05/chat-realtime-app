import { create } from 'zustand';
import { api } from '../api/client.js';
import { folderOf } from '../lib/conversation.js';
import { compareIds, maxId, sameId } from '../lib/ids.js';
import { meId } from './authStore.js';
import { useUi } from './miscStores.js';
import { registerReset } from './reset.js';

const emptyFolder = () => ({ loaded: false, loading: false, hasMore: false, cursor: null });
const initialState = () => ({
  byId: {},
  folders: { inbox: emptyFolder(), requests: emptyFolder(), archived: emptyFolder() },
  unread: { inbox: 0, requests: 0 },
  missing: {}, // id → true khi API trả 404 (đã rời / không có quyền)
});

// Tin cuối dạng gọn để hiển thị ở danh sách
export const toLastMessage = (m) => ({
  id: m.id,
  conversationId: m.conversationId,
  senderId: m.sender?.id ?? m.senderId,
  senderName: m.sender?.fullName ?? m.senderName,
  type: m.type,
  content: m.content,
  systemPayload: m.systemPayload,
  createdAt: m.createdAt,
  editedAt: m.editedAt,
  deletedAt: m.deletedAt,
  attachments: m.attachments,
});

let unreadTimer;
const inflight = new Map();

export const useConversations = create((set, get) => ({
  ...initialState(),

  async loadFolder(folder, { force = false } = {}) {
    const state = get().folders[folder];
    if (state.loading || (state.loaded && !force)) return;
    set((s) => ({ folders: { ...s.folders, [folder]: { ...s.folders[folder], loading: true } } }));
    try {
      const res = await api.conversations({ folder, limit: 30 });
      get().upsertMany(res.items);
      set((s) => ({
        folders: { ...s.folders, [folder]: { loaded: true, loading: false, hasMore: res.hasMore, cursor: res.nextCursor } },
      }));
    } catch (error) {
      set((s) => ({ folders: { ...s.folders, [folder]: { ...s.folders[folder], loading: false } } }));
      throw error;
    }
  },

  async loadMore(folder) {
    const state = get().folders[folder];
    if (state.loading || !state.hasMore || !state.cursor) return;
    set((s) => ({ folders: { ...s.folders, [folder]: { ...state, loading: true } } }));
    try {
      const res = await api.conversations({ folder, limit: 30, ...state.cursor });
      get().upsertMany(res.items);
      set((s) => ({ folders: { ...s.folders, [folder]: { loaded: true, loading: false, hasMore: res.hasMore, cursor: res.nextCursor } } }));
    } catch {
      set((s) => ({ folders: { ...s.folders, [folder]: { ...state, loading: false } } }));
    }
  },

  // Sau khi kết nối lại: tải lại trang đầu các thư mục đã mở
  async refreshLoaded() {
    const { folders } = get();
    await Promise.all(
      Object.entries(folders)
        .filter(([, f]) => f.loaded)
        .map(([folder]) => get().loadFolder(folder, { force: true }).catch(() => {})),
    );
    get().refreshUnread();
  },

  // Nạp một hội thoại (gộp các lần gọi trùng)
  fetchOne(id) {
    if (inflight.has(id)) return inflight.get(id);
    const promise = api
      .conversation(id)
      .then((conversation) => {
        get().upsert(conversation);
        return conversation;
      })
      .catch((error) => {
        if (error.status === 404) {
          get().remove(id);
          set((s) => ({ missing: { ...s.missing, [id]: true } }));
          return null;
        }
        throw error;
      })
      .finally(() => inflight.delete(id));
    inflight.set(id, promise);
    return promise;
  },

  upsert(conversation) {
    set((s) => {
      const { [conversation.id]: _gone, ...missing } = s.missing;
      return { byId: { ...s.byId, [conversation.id]: conversation }, missing };
    });
  },

  upsertMany(list) {
    if (list.length === 0) return;
    set((s) => {
      const byId = { ...s.byId };
      for (const c of list) byId[c.id] = c;
      return { byId };
    });
  },

  patch(id, updater) {
    set((s) => {
      const current = s.byId[id];
      if (!current) return {};
      const next = typeof updater === 'function' ? updater(current) : { ...current, ...updater };
      return { byId: { ...s.byId, [id]: next } };
    });
  },

  remove(id) {
    set((s) => {
      if (!s.byId[id]) return {};
      const { [id]: _removed, ...byId } = s.byId;
      return { byId };
    });
    get().refreshUnread();
  },

  // ---- Áp dụng sự kiện realtime ----
  applyNewMessage(message) {
    const conversation = get().byId[message.conversationId];
    if (!conversation) {
      get().fetchOne(message.conversationId).catch(() => {});
      get().refreshUnread();
      return;
    }
    const me = meId();
    // Tin của tôi, hoặc tin đến hội thoại tôi đang xem ở cuối danh sách: không tăng số chưa đọc
    const mine = sameId(message.sender?.id, me) || sameId(useUi.getState().viewingId, message.conversationId);
    if (conversation.lastMessage && compareIds(conversation.lastMessage.id, message.id) > 0) return;

    get().patch(message.conversationId, (c) => ({
      ...c,
      lastMessage: toLastMessage(message),
      lastMessageAt: message.createdAt,
      activityAt: message.createdAt,
      unreadCount: mine ? 0 : (c.unreadCount ?? 0) + 1,
      me: { ...c.me, archived: false, lastReadMessageId: mine ? message.id : c.me.lastReadMessageId },
      members: mine
        ? c.members.map((m) => (sameId(m.id, me) ? { ...m, lastReadMessageId: message.id, lastDeliveredMessageId: message.id } : m))
        : c.members,
    }));
    get().refreshUnread();
  },

  applyMessageUpdate(update) {
    const conversation = get().byId[update.conversationId];
    if (!conversation?.lastMessage || !sameId(conversation.lastMessage.id, update.id)) return;
    get().patch(update.conversationId, (c) => ({ ...c, lastMessage: { ...c.lastMessage, ...update } }));
  },

  applyRead({ conversationId, userId, lastReadMessageId }) {
    const me = meId();
    get().patch(conversationId, (c) => {
      const members = c.members.map((m) =>
        sameId(m.id, userId) ? { ...m, lastReadMessageId: maxId(m.lastReadMessageId ?? '0', lastReadMessageId) } : m,
      );
      if (!sameId(userId, me)) return { ...c, members };
      const myRead = maxId(c.me.lastReadMessageId ?? '0', lastReadMessageId);
      const caughtUp = !c.lastMessage || compareIds(myRead, c.lastMessage.id) >= 0;
      return { ...c, members, me: { ...c.me, lastReadMessageId: myRead }, unreadCount: caughtUp ? 0 : c.unreadCount };
    });
    if (sameId(userId, me)) get().refreshUnread();
  },

  applyDelivered({ conversationId, userId, lastDeliveredMessageId }) {
    get().patch(conversationId, (c) => ({
      ...c,
      members: c.members.map((m) =>
        sameId(m.id, userId) ? { ...m, lastDeliveredMessageId: maxId(m.lastDeliveredMessageId ?? '0', lastDeliveredMessageId) } : m,
      ),
    }));
  },

  applySettings({ conversationId, mutedUntil, archived }) {
    get().patch(conversationId, (c) => ({ ...c, me: { ...c.me, mutedUntil, archived } }));
    get().refreshUnread();
  },

  applyUpdated({ conversationId, ...changes }) {
    const known = get().byId[conversationId];
    if (!known) return;
    get().patch(conversationId, (c) => {
      const next = { ...c, ...changes };
      if (changes.members) {
        // giữ quyền (role) của tôi khớp với danh sách thành viên mới
        const mine = changes.members.find((m) => sameId(m.id, meId()));
        if (mine) next.me = { ...c.me, role: mine.role };
      }
      return next;
    });
  },

  // Đánh dấu đã đọc ngay trên giao diện, rồi gọi API
  markReadLocal(conversationId, messageId) {
    const me = meId();
    get().patch(conversationId, (c) => ({
      ...c,
      unreadCount: 0,
      me: { ...c.me, lastReadMessageId: maxId(c.me.lastReadMessageId ?? '0', messageId) },
      members: c.members.map((m) => (sameId(m.id, me) ? { ...m, lastReadMessageId: maxId(m.lastReadMessageId ?? '0', messageId) } : m)),
    }));
    get().refreshUnread();
  },

  refreshUnread() {
    clearTimeout(unreadTimer);
    unreadTimer = setTimeout(async () => {
      try {
        const unread = await api.unreadSummary();
        set({ unread });
      } catch {
        /* bỏ qua: badge sẽ cập nhật lần sau */
      }
    }, 400);
  },
}));

registerReset(() => {
  inflight.clear();
  useConversations.setState(initialState());
});

// Danh sách hội thoại của một thư mục, sắp theo hoạt động mới nhất
export function selectFolder(byId, folder) {
  return Object.values(byId)
    .filter((c) => c.lastMessage && folderOf(c) === folder)
    .sort((a, b) => {
      const diff = new Date(b.activityAt) - new Date(a.activityAt);
      return diff !== 0 ? diff : compareIds(b.id, a.id);
    });
}
