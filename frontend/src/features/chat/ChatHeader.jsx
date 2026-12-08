import { Link } from 'react-router-dom';
import { ChevronLeft, Info, Phone, Video } from 'lucide-react';
import { Avatar, GroupAvatar } from '../../components/ui/Avatar.jsx';
import { FOLDER_PATHS, conversationTitle, folderOf, otherMembers, peerOf } from '../../lib/conversation.js';
import { formatPresence } from '../../lib/format.js';
import { useAuth } from '../../stores/authStore.js';
import { usePresence, useUi } from '../../stores/miscStores.js';
import { ActiveCallBanner } from '../calls/ActiveCallBanner.jsx';
import { useCallActions } from '../calls/useCallActions.js';
import styles from './Chat.module.css';

export function ChatHeader({ conversation }) {
  const me = useAuth((s) => s.user);
  const peer = peerOf(conversation, me.id);
  const others = otherMembers(conversation, me.id);
  const presence = usePresence((s) => (peer ? s.byUser[peer.id] : null));
  const anyOnline = usePresence((s) => others.some((m) => s.byUser[m.id]?.online));
  const infoOpen = useUi((s) => s.infoOpen);
  const { canCall, startCall } = useCallActions(conversation);

  const subtitle =
    conversation.type === 'group'
      ? `${conversation.members.length} thành viên${anyOnline ? ' · Có người đang hoạt động' : ''}`
      : peer?.status === 'request'
        ? 'Chưa chấp nhận tin nhắn của bạn'
        : formatPresence(presence) ?? 'Thành viên SonChat';

  return (
    <>
      <header className={styles.header}>
        <Link to={FOLDER_PATHS[folderOf(conversation)]} className={`icon-btn ${styles.back}`} aria-label="Quay lại">
          <ChevronLeft size={22} />
        </Link>
        <button className={styles.headerIdentity} onClick={() => useUi.getState().setInfoOpen(true)}>
          {conversation.type === 'group' ? (
            <GroupAvatar conversation={conversation} members={others} size={42} online={anyOnline} />
          ) : (
            <Avatar user={peer} size={42} online={presence?.online} />
          )}
          <span className={styles.headerText}>
            <strong className="truncate">{conversationTitle(conversation, me.id)}</strong>
            <span className={`truncate ${presence?.online ? styles.onlineText : ''}`}>{subtitle}</span>
          </span>
        </button>
        <div className={styles.headerActions}>
          <button className="icon-btn brand" disabled={!canCall} onClick={() => startCall('audio')} aria-label="Gọi thoại" title="Gọi thoại">
            <Phone size={20} />
          </button>
          <button className="icon-btn brand" disabled={!canCall} onClick={() => startCall('video')} aria-label="Gọi video" title="Gọi video">
            <Video size={22} />
          </button>
          <button
            className={`icon-btn brand ${infoOpen ? styles.infoActive : ''}`}
            onClick={() => useUi.getState().toggleInfo()}
            aria-label="Thông tin về cuộc trò chuyện"
            title="Thông tin về cuộc trò chuyện"
          >
            <Info size={21} />
          </button>
        </div>
      </header>
      <ActiveCallBanner conversation={conversation} />
    </>
  );
}
