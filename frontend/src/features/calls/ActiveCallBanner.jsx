import { Phone, Video } from 'lucide-react';
import { sameId } from '../../lib/ids.js';
import { useAuth } from '../../stores/authStore.js';
import { useCalls } from '../../stores/callStore.js';
import styles from './Calls.module.css';

// Banner dưới header khi hội thoại đang có cuộc gọi mà tôi chưa ở trong đó
export function ActiveCallBanner({ conversation }) {
  const me = useAuth((s) => s.user);
  const fromStore = useCalls((s) => s.active[conversation.id]);
  const currentId = useCalls((s) => s.current?.call.id);
  const ringingMe = useCalls((s) => s.incoming.some((x) => sameId(x.conversationId, conversation.id)));
  const call = fromStore === undefined ? conversation.activeCall : fromStore;

  if (!call || sameId(call.id, currentId) || ringingMe || conversation.me.status !== 'active') return null;
  const joined = call.participants.filter((p) => p.status === 'joined');
  if (joined.length === 0) return null;
  const Icon = call.mediaType === 'video' ? Video : Phone;
  const meJoined = joined.some((p) => sameId(p.userId, me.id));

  return (
    <div className={styles.banner}>
      <span className={styles.bannerIcon}>
        <Icon size={16} />
      </span>
      <span className={styles.bannerText}>
        <strong>{call.mediaType === 'video' ? 'Cuộc gọi video' : 'Cuộc gọi thoại'} đang diễn ra</strong>
        <small>{joined.map((p) => p.fullName).join(', ')}</small>
      </span>
      <button className="btn btn-primary btn-sm" onClick={() => useCalls.getState().join(call.id)}>
        {meJoined ? 'Quay lại' : 'Tham gia'}
      </button>
    </div>
  );
}
