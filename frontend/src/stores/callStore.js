import { create } from 'zustand';
import toast from 'react-hot-toast';
import { api } from '../api/client.js';
import { sameId } from '../lib/ids.js';
import { meId } from './authStore.js';
import { useConversations } from './conversationsStore.js';
import { registerReset } from './reset.js';

const ACTIVE = ['ringing', 'ongoing'];

const END_TEXT = {
  declined: 'Cuộc gọi bị từ chối',
  missed: 'Không có ai trả lời',
  cancelled: 'Cuộc gọi đã bị hủy',
  ended: 'Cuộc gọi đã kết thúc',
};

export const useCalls = create((set, get) => ({
  incoming: [], // [{ call, caller, conversationId }]
  current: null, // { call, token, livekitUrl, minimized }
  active: {}, // conversationId → call (để hiện banner "Tham gia")

  async start(conversationId, mediaType) {
    if (get().current) return toast.error('Bạn đang ở trong một cuộc gọi');
    try {
      const res = await api.startCall(conversationId, mediaType);
      set({ current: { ...res, minimized: false } });
    } catch (error) {
      toast.error(error.message);
    }
  },

  async join(callId) {
    if (get().current?.call.id === callId) return set((s) => ({ current: { ...s.current, minimized: false } }));
    if (get().current) return toast.error('Hãy kết thúc cuộc gọi hiện tại trước');
    set((s) => ({ incoming: s.incoming.filter((x) => !sameId(x.call.id, callId)) }));
    try {
      const res = await api.joinCall(callId);
      set({ current: { ...res, minimized: false } });
    } catch (error) {
      toast.error(error.message);
    }
  },

  async decline(callId) {
    set((s) => ({ incoming: s.incoming.filter((x) => !sameId(x.call.id, callId)) }));
    await api.declineCall(callId).catch(() => {});
  },

  async hangup() {
    const current = get().current;
    if (!current) return;
    set({ current: null });
    await api.leaveCall(current.call.id).catch(() => {});
  },

  toggleMinimized: () => set((s) => (s.current ? { current: { ...s.current, minimized: !s.current.minimized } } : {})),

  // ---- Sự kiện realtime ----
  addIncoming(payload) {
    if (sameId(get().current?.call.id, payload.call.id)) return;
    set((s) => ({ incoming: [...s.incoming.filter((x) => !sameId(x.call.id, payload.call.id)), payload] }));
  },

  handledElsewhere({ callId }) {
    set((s) => ({ incoming: s.incoming.filter((x) => !sameId(x.call.id, callId)) }));
  },

  applyUpdate(call) {
    const me = meId();
    const stillActive = ACTIVE.includes(call.status);
    const myStatus = call.participants.find((p) => sameId(p.userId, me))?.status;

    set((s) => {
      const next = { active: { ...s.active, [call.conversationId]: stillActive ? call : null } };
      // Hết đổ chuông với tôi (đã nhận ở thiết bị khác, nhỡ, cuộc gọi kết thúc)
      next.incoming = s.incoming.filter((x) => !sameId(x.call.id, call.id) || (stillActive && myStatus === 'invited'));
      if (sameId(s.current?.call.id, call.id)) {
        next.current = stillActive && myStatus === 'joined' ? { ...s.current, call } : null;
        if (!stillActive) toast(END_TEXT[call.status] ?? 'Cuộc gọi đã kết thúc', { icon: '📞' });
      }
      return next;
    });

    useConversations.getState().patch(call.conversationId, (c) => ({ ...c, activeCall: stillActive ? call : null }));
  },
}));

registerReset(() => useCalls.setState({ incoming: [], current: null, active: {} }));
