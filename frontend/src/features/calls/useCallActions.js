import { peerOf } from '../../lib/conversation.js';
import { useAuth } from '../../stores/authStore.js';
import { useCalls } from '../../stores/callStore.js';

// Có gọi được trong hội thoại này không + hàm bắt đầu cuộc gọi
export function useCallActions(conversation) {
  const me = useAuth((s) => s.user);
  const inCall = useCalls((s) => Boolean(s.current));
  const peer = peerOf(conversation, me.id);

  const canCall =
    !inCall &&
    conversation.me.status === 'active' &&
    !conversation.block?.byMe &&
    !conversation.block?.byThem &&
    (conversation.type === 'group' || peer?.status === 'active');

  return {
    canCall,
    startCall: (mediaType) => useCalls.getState().start(conversation.id, mediaType),
  };
}
