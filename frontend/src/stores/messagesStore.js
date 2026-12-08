import { create } from 'zustand';
import toast from 'react-hot-toast';
import { api } from '../api/client.js';
import { compareIds, newClientId, sameId } from '../lib/ids.js';
import { useAuth } from './authStore.js';
import { useConversations } from './conversationsStore.js';
import { registerReset } from './reset.js';

const PAGE = 30;

const emptyThread = () => ({
  ids: [],
  byId: {},
  pending: [], // tin đang gửi / gửi lỗi (gửi lạc quan)
  loaded: false,
  loading: false,
  loadingOlder: false,
  loadingNewer: false,
  hasMoreBefore: false,
  hasMoreAfter: false,
  highlightId: null,
  error: null,
});

const kindOf = (file) => (file.type.startsWith('image/') ? 'image' : file.type.startsWith('video/') ? 'video' : 'file');

const revokePreviews = (pending) => pending?.localFiles?.forEach((f) => f.previewUrl && URL.revokeObjectURL(f.previewUrl));

const sortIds = (ids) => [...new Set(ids)].sort(compareIds);

function mergeItems(thread, items) {
  const byId = { ...thread.byId };
  for (const m of items) byId[m.id] = m;
  return { byId, ids: sortIds([...thread.ids, ...items.map((m) => m.id)]) };
}

export const useMessages = create((set, get) => ({
  threads: {},

  thread: (conversationId) => get().threads[conversationId] ?? emptyThread(),

  _update(conversationId, fn) {
    set((s) => ({ threads: { ...s.threads, [conversationId]: fn(s.threads[conversationId] ?? emptyThread()) } }));
  },

  async loadLatest(conversationId) {
    if (get().thread(conversationId).loading) return;
    get()._update(conversationId, (t) => ({ ...t, loading: true, error: null }));
    try {
      const res = await api.messages(conversationId, { limit: PAGE });
      get()._update(conversationId, (t) => ({
        ...t,
        ...mergeItems({ ids: [], byId: {} }, res.items),
        loaded: true,
        loading: false,
        hasMoreBefore: res.hasMoreBefore,
        hasMoreAfter: false,
        highlightId: null,
      }));
    } catch (error) {
      get()._update(conversationId, (t) => ({ ...t, loading: false, error: error.message }));
    }
  },

  async loadOlder(conversationId) {
    const t = get().thread(conversationId);
    if (!t.loaded || t.loadingOlder || !t.hasMoreBefore || t.ids.length === 0) return;
    get()._update(conversationId, (x) => ({ ...x, loadingOlder: true }));
    try {
      const res = await api.messages(conversationId, { before: t.ids[0], limit: PAGE });
      get()._update(conversationId, (x) => ({ ...x, ...mergeItems(x, res.items), loadingOlder: false, hasMoreBefore: res.hasMoreBefore }));
    } catch (error) {
      get()._update(conversationId, (x) => ({ ...x, loadingOlder: false }));
      toast.error(error.message);
    }
  },

  async loadNewer(conversationId) {
    const t = get().thread(conversationId);
    if (!t.loaded || t.loadingNewer || !t.hasMoreAfter || t.ids.length === 0) return;
    get()._update(conversationId, (x) => ({ ...x, loadingNewer: true }));
    try {
      const res = await api.messages(conversationId, { after: t.ids.at(-1), limit: PAGE });
      get()._update(conversationId, (x) => ({ ...x, ...mergeItems(x, res.items), loadingNewer: false, hasMoreAfter: res.hasMoreAfter }));
    } catch (error) {
      get()._update(conversationId, (x) => ({ ...x, loadingNewer: false }));
      toast.error(error.message);
    }
  },

  // Nhảy tới một tin (tin được trả lời, kết quả tìm kiếm)
  async jumpTo(conversationId, messageId) {
    const t = get().thread(conversationId);
    if (t.byId[messageId]) {
      get()._update(conversationId, (x) => ({ ...x, highlightId: messageId }));
      return;
    }
    try {
      const res = await api.messages(conversationId, { around: messageId, limit: 40 });
      get()._update(conversationId, (x) => ({
        ...x,
        ...mergeItems({ ids: [], byId: {} }, res.items),
        loaded: true,
        hasMoreBefore: res.hasMoreBefore,
        hasMoreAfter: res.hasMoreAfter,
        highlightId: messageId,
      }));
    } catch (error) {
      toast.error(error.message);
    }
  },

  clearHighlight(conversationId) {
    get()._update(conversationId, (x) => ({ ...x, highlightId: null }));
  },

  // Sau khi mất kết nối: lấy các tin mới hơn tin cuối đang có
  async syncAfter(conversationId) {
    const t = get().thread(conversationId);
    if (!t.loaded || t.hasMoreAfter) return;
    if (t.ids.length === 0) return get().loadLatest(conversationId);
    try {
      const res = await api.messages(conversationId, { after: t.ids.at(-1), limit: 100 });
      if (res.hasMoreAfter) return get().loadLatest(conversationId);
      get()._update(conversationId, (x) => ({ ...x, ...mergeItems(x, res.items) }));
    } catch {
      /* lần đồng bộ sau sẽ thử lại */
    }
  },

  // Tin mới (từ socket hoặc từ phản hồi gửi tin)
  addIncoming(message) {
    const t = get().threads[message.conversationId];
    if (!t) return;
    const matched = t.pending.find((p) => p.clientMessageId && p.clientMessageId === message.clientMessageId);
    if (matched) revokePreviews(matched);
    get()._update(message.conversationId, (x) => {
      const pending = x.pending.filter((p) => p.clientMessageId !== message.clientMessageId);
      // đang xem đoạn cũ (sau khi nhảy tới tin): không chèn để tránh khoảng trống
      if (!x.loaded || (x.hasMoreAfter && !x.byId[message.id])) return { ...x, pending };
      return { ...x, ...mergeItems(x, [message]), pending };
    });
  },

  applyUpdate(update) {
    get()._update(update.conversationId, (x) => {
      if (!x.byId[update.id]) return x;
      return { ...x, byId: { ...x.byId, [update.id]: { ...x.byId[update.id], ...update } } };
    });
  },

  applyReaction({ conversationId, messageId, userId, emoji }) {
    get()._update(conversationId, (x) => {
      const message = x.byId[messageId];
      if (!message) return x;
      const reactions = message.reactions.filter((r) => !sameId(r.userId, userId));
      if (emoji) reactions.push({ userId, emoji });
      return { ...x, byId: { ...x.byId, [messageId]: { ...message, reactions } } };
    });
  },

  hide(conversationId, messageId) {
    get()._update(conversationId, (x) => {
      if (!x.byId[messageId]) return x;
      const { [messageId]: _hidden, ...byId } = x.byId;
      return { ...x, byId, ids: x.ids.filter((id) => !sameId(id, messageId)) };
    });
  },

  drop(conversationId) {
    get().threads[conversationId]?.pending.forEach(revokePreviews);
    set((s) => {
      const { [conversationId]: _dropped, ...threads } = s.threads;
      return { threads };
    });
  },

  // ---- Gửi lạc quan ----
  send(conversationId, { content, files = [], replyTo = null }) {
    const user = useAuth.getState().user;
    const pending = {
      clientMessageId: newClientId(),
      conversationId,
      content: content?.trim() || null,
      files,
      localFiles: files.map((f) => ({
        name: f.name,
        size: f.size,
        kind: kindOf(f),
        previewUrl: kindOf(f) === 'file' ? null : URL.createObjectURL(f),
      })),
      replyTo,
      sender: { id: user.id, fullName: user.fullName, avatarUrl: user.avatarUrl },
      createdAt: new Date().toISOString(),
      status: 'sending',
      progress: 0,
      uploadedIds: null,
      error: null,
    };
    get()._update(conversationId, (x) => ({ ...x, pending: [...x.pending, pending] }));
    return get()._deliver(conversationId, pending.clientMessageId);
  },

  _patchPending(conversationId, clientMessageId, changes) {
    get()._update(conversationId, (x) => ({
      ...x,
      pending: x.pending.map((p) => (p.clientMessageId === clientMessageId ? { ...p, ...changes } : p)),
    }));
  },

  async _deliver(conversationId, clientMessageId) {
    const p = get().thread(conversationId).pending.find((x) => x.clientMessageId === clientMessageId);
    if (!p) return;
    get()._patchPending(conversationId, clientMessageId, { status: 'sending', error: null });
    try {
      let attachmentIds = p.uploadedIds;
      if (p.files.length > 0 && !attachmentIds) {
        const uploaded = await api.uploadAttachments(p.files, (progress) =>
          get()._patchPending(conversationId, clientMessageId, { progress }),
        );
        attachmentIds = uploaded.map((a) => a.id);
        get()._patchPending(conversationId, clientMessageId, { uploadedIds: attachmentIds, progress: 1 });
      }
      const message = await api.sendMessage(conversationId, {
        clientMessageId,
        content: p.content ?? undefined,
        attachmentIds: attachmentIds ?? undefined,
        replyToMessageId: p.replyTo?.id ?? undefined,
      });
      get().addIncoming(message);
      useConversations.getState().applyNewMessage(message);
    } catch (error) {
      get()._patchPending(conversationId, clientMessageId, { status: 'failed', error: error.message });
      // lỗi không thể thử lại (bị chặn, không còn là thành viên...) thì báo ngay
      if (error.status && error.status < 500 && error.status !== 429) toast.error(error.message);
    }
  },

  retry(conversationId, clientMessageId) {
    return get()._deliver(conversationId, clientMessageId);
  },

  discard(conversationId, clientMessageId) {
    const p = get().thread(conversationId).pending.find((x) => x.clientMessageId === clientMessageId);
    revokePreviews(p);
    get()._update(conversationId, (x) => ({ ...x, pending: x.pending.filter((y) => y.clientMessageId !== clientMessageId) }));
  },
}));

registerReset(() => {
  Object.values(useMessages.getState().threads).forEach((t) => t.pending.forEach(revokePreviews));
  useMessages.setState({ threads: {} });
});
