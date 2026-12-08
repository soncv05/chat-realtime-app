import { Phone, PhoneMissed, Video } from 'lucide-react';
import { systemText } from '../../lib/conversation.js';
import { formatTime } from '../../lib/format.js';
import { sameId } from '../../lib/ids.js';
import styles from '../chat/Chat.module.css';

// Thẻ lịch sử cuộc gọi trong khung chat
export function CallMessage({ message, meId, onCallBack }) {
  const p = message.systemPayload ?? {};
  const missed = p.action === 'call_missed';
  const outgoing = sameId(message.sender?.id, meId);
  const Icon = missed ? PhoneMissed : p.mediaType === 'video' ? Video : Phone;
  return (
    <div className={`${styles.callRow} ${outgoing ? styles.callRowMine : ''}`}>
      <div className={styles.callCard}>
        <span className={`${styles.callIcon} ${missed ? styles.callMissed : ''}`}>
          <Icon size={18} />
        </span>
        <span className={styles.callText}>
          <strong>{missed && outgoing ? `Cuộc gọi ${p.mediaType === 'video' ? 'video' : 'thoại'} không được trả lời` : systemText(message, meId)}</strong>
          <small>{formatTime(message.createdAt)}</small>
        </span>
        {onCallBack && (
          <button className="btn btn-secondary btn-sm" onClick={() => onCallBack(p.mediaType)}>
            Gọi lại
          </button>
        )}
      </div>
    </div>
  );
}
