import { create } from 'zustand';
import { registerReset } from './reset.js';

// Trạng thái giao diện theo từng hội thoại: đang trả lời / đang sửa tin nào, bản nháp
export const useChatUi = create((set) => ({
  replyTo: {},
  editing: {},
  drafts: {},

  setReplyTo: (conversationId, message) =>
    set((s) => ({ replyTo: { ...s.replyTo, [conversationId]: message }, editing: { ...s.editing, [conversationId]: null } })),
  setEditing: (conversationId, message) =>
    set((s) => ({ editing: { ...s.editing, [conversationId]: message }, replyTo: { ...s.replyTo, [conversationId]: null } })),
  setDraft: (conversationId, text) => set((s) => ({ drafts: { ...s.drafts, [conversationId]: text } })),
}));

registerReset(() => useChatUi.setState({ replyTo: {}, editing: {}, drafts: {} }));
