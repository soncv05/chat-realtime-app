import { Suspense, lazy, useEffect } from 'react';
import { Phone, PhoneOff, Video } from 'lucide-react';
import { Avatar } from '../../components/ui/Avatar.jsx';
import { conversationTitle, isMuted } from '../../lib/conversation.js';
import { useAuth } from '../../stores/authStore.js';
import { useCalls } from '../../stores/callStore.js';
import { useConversations } from '../../stores/conversationsStore.js';
import { playRingtone } from './ringtone.js';
import styles from './Calls.module.css';

// Thư viện LiveKit khá nặng → chỉ tải khi thực sự vào cuộc gọi
const CallRoom = lazy(() => import('./CallRoom.jsx').then((m) => ({ default: m.CallRoom })));

function IncomingCall({ item }) {
  const me = useAuth((s) => s.user);
  const conversation = useConversations((s) => s.byId[item.conversationId]);
  const muted = conversation ? isMuted(conversation) : false;
  const isGroup = conversation?.type === 'group';
  const video = item.call.mediaType === 'video';

  // Đổ chuông (hội thoại đã tắt thông báo thì chỉ hiện, không reo)
  useEffect(() => (muted ? undefined : playRingtone()), [muted]);

  return (
    <div className={styles.incoming} role="alertdialog" aria-label="Cuộc gọi đến">
      <div className={styles.pulse}>
        <Avatar user={item.caller} size={96} />
      </div>
      <h2>{item.caller.fullName}</h2>
      <p>
        {video ? 'Cuộc gọi video đến' : 'Cuộc gọi thoại đến'}
        {isGroup && conversation ? ` · nhóm ${conversationTitle(conversation, me.id)}` : ''}
      </p>
      <div className={styles.incomingActions}>
        <button className={`${styles.round} ${styles.decline}`} onClick={() => useCalls.getState().decline(item.call.id)} aria-label="Từ chối">
          <PhoneOff size={26} />
        </button>
        <button className={`${styles.round} ${styles.accept}`} onClick={() => useCalls.getState().join(item.call.id)} aria-label="Nhận cuộc gọi">
          {video ? <Video size={26} /> : <Phone size={26} />}
        </button>
      </div>
      <div className={styles.incomingLabels}>
        <span>Từ chối</span>
        <span>Trả lời</span>
      </div>
    </div>
  );
}

// Lớp hiển thị cuộc gọi đến và cửa sổ cuộc gọi, nằm trên toàn bộ ứng dụng
export function CallLayer() {
  const incoming = useCalls((s) => s.incoming);
  const current = useCalls((s) => s.current);

  return (
    <>
      {current && (
        <Suspense fallback={<div className={styles.room} />}>
          <CallRoom key={current.call.id} current={current} />
        </Suspense>
      )}
      {!current && incoming.length > 0 && (
        <div className={styles.incomingBackdrop}>
          <IncomingCall key={incoming[0].call.id} item={incoming[0]} />
        </div>
      )}
    </>
  );
}
