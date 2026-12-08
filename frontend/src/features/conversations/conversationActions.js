import toast from 'react-hot-toast';
import { api } from '../../api/client.js';
import { confirm } from '../../components/ui/confirm.js';
import { useConversations } from '../../stores/conversationsStore.js';

export const MUTE_OPTIONS = [
  ['15 phút', 15 * 60 * 1000],
  ['1 giờ', 60 * 60 * 1000],
  ['8 giờ', 8 * 60 * 60 * 1000],
  ['24 giờ', 24 * 60 * 60 * 1000],
  ['Cho đến khi tôi bật lại', null],
];

export const muteUntil = (ms) => (ms ? new Date(Date.now() + ms).toISOString() : '9999-12-31T00:00:00.000Z');

export async function updateSettings(conversationId, body, successText) {
  try {
    const settings = await api.updateSettings(conversationId, body);
    useConversations.getState().applySettings(settings);
    if (successText) toast.success(successText);
  } catch (error) {
    toast.error(error.message);
  }
}

export async function deleteConversation(conversation, title) {
  const ok = await confirm({
    title: 'Xóa đoạn chat?',
    message: `Toàn bộ tin nhắn với ${title} sẽ bị xóa ở phía bạn. Người kia vẫn thấy cuộc trò chuyện. Không thể hoàn tác.`,
    confirmText: 'Xóa đoạn chat',
    danger: true,
  });
  if (!ok) return false;
  try {
    await api.deleteConversation(conversation.id);
    useConversations.getState().remove(conversation.id);
    toast.success('Đã xóa đoạn chat');
    return true;
  } catch (error) {
    toast.error(error.message);
    return false;
  }
}
