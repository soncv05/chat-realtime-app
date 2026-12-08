import { memo } from 'react';
import { Link } from 'react-router-dom';
import { Archive, ArchiveRestore, Bell, BellOff, CheckCheck, MoreHorizontal, Trash2 } from 'lucide-react';
import { api } from '../../api/client.js';
import { Avatar, GroupAvatar } from '../../components/ui/Avatar.jsx';
import { Menu } from '../../components/ui/Menu.jsx';
import { conversationPath, conversationTitle, isMuted, messagePreview, otherMembers, peerOf } from '../../lib/conversation.js';
import { formatListTime } from '../../lib/format.js';
import { compareIds, sameId } from '../../lib/ids.js';
import { useAuth } from '../../stores/authStore.js';
import { useConversations } from '../../stores/conversationsStore.js';
import { usePresence, useTyping } from '../../stores/miscStores.js';
import { deleteConversation, muteUntil, updateSettings } from './conversationActions.js';
import styles from './Conversations.module.css';

// Dấu trạng thái tin cuối của tôi: đã xem (avatar nhỏ) / đã nhận / đã gửi
function LastMessageStatus({ conversation, meId }) {
  const last = conversation.lastMessage;
  if (!last || !sameId(last.senderId, meId) || last.type === 'system' || last.deletedAt) return null;
  const others = otherMembers(conversation, meId);
  const seen = others.filter((m) => compareIds(m.lastReadMessageId ?? '0', last.id) >= 0);
  if (seen.length > 0) {
    return (
      <span className={styles.seen} title={`Đã xem: ${seen.map((m) => m.fullName).join(', ')}`}>
        <Avatar user={seen[0]} size={15} />
      </span>
    );
  }
  const delivered = others.some((m) => compareIds(m.lastDeliveredMessageId ?? '0', last.id) >= 0);
  return <CheckCheck size={15} className={delivered ? styles.delivered : styles.sent} aria-label={delivered ? 'Đã nhận' : 'Đã gửi'} />;
}

export const ConversationItem = memo(function ConversationItem({ conversation, active }) {
  const me = useAuth((s) => s.user);
  const peer = peerOf(conversation, me.id);
  const online = usePresence((s) => (peer ? s.byUser[peer.id]?.online : false));
  const typers = useTyping((s) => s.byConversation[conversation.id]);
  const typingUser = typers && Object.keys(typers).find((id) => !sameId(id, me.id));
  const title = conversationTitle(conversation, me.id);
  const unread = conversation.unreadCount > 0;
  const muted = isMuted(conversation);
  const isRequest = conversation.me.status === 'request';

  const preview = typingUser
    ? 'Đang nhập…'
    : messagePreview(conversation.lastMessage, conversation, me.id);

  const menuItems = [
    unread && {
      label: 'Đánh dấu là đã đọc',
      icon: <CheckCheck size={17} />,
      onClick: () => {
        useConversations.getState().markReadLocal(conversation.id, conversation.lastMessage.id);
        api.markRead(conversation.id, conversation.lastMessage.id).catch(() => {});
      },
    },
    !isRequest &&
      (muted
        ? { label: 'Bật thông báo', icon: <Bell size={17} />, onClick: () => updateSettings(conversation.id, { mutedUntil: null }, 'Đã bật thông báo') }
        : { label: 'Tắt thông báo 8 giờ', icon: <BellOff size={17} />, onClick: () => updateSettings(conversation.id, { mutedUntil: muteUntil(8 * 3600 * 1000) }, 'Đã tắt thông báo 8 giờ') }),
    !isRequest &&
      (conversation.me.archived
        ? { label: 'Bỏ lưu trữ', icon: <ArchiveRestore size={17} />, onClick: () => updateSettings(conversation.id, { archived: false }, 'Đã chuyển về Đoạn chat') }
        : { label: 'Lưu trữ đoạn chat', icon: <Archive size={17} />, onClick: () => updateSettings(conversation.id, { archived: true }, 'Đã lưu trữ đoạn chat') }),
    'divider',
    { label: 'Xóa đoạn chat', icon: <Trash2 size={17} />, danger: true, onClick: () => deleteConversation(conversation, title) },
  ];

  return (
    <div className={`${styles.item} ${active ? styles.itemActive : ''} ${unread ? styles.unread : ''}`}>
      <Link to={conversationPath(conversation)} className={styles.itemLink}>
        {conversation.type === 'group' ? (
          <GroupAvatar conversation={conversation} members={otherMembers(conversation, me.id)} size={52} />
        ) : (
          <Avatar user={peer} size={52} online={online} />
        )}
        <div className={styles.itemBody}>
          <div className={styles.itemTitle}>
            <span className="truncate">{title}</span>
            {muted && <BellOff size={13} className="subtle" aria-label="Đã tắt thông báo" />}
          </div>
          <div className={styles.itemPreview}>
            <span className={`truncate ${typingUser ? styles.typing : ''}`}>{preview}</span>
            <span className={styles.dotSep}>·</span>
            <span className={styles.time}>{formatListTime(conversation.lastMessage?.createdAt ?? conversation.activityAt)}</span>
          </div>
        </div>
        <div className={styles.itemMeta}>
          {unread ? (
            <span className={`${styles.unreadDot} ${muted ? styles.mutedDot : ''}`}>{conversation.unreadCount > 9 ? '9+' : conversation.unreadCount}</span>
          ) : (
            <LastMessageStatus conversation={conversation} meId={me.id} />
          )}
        </div>
      </Link>
      <Menu
        className={styles.itemMenu}
        items={menuItems}
        trigger={
          <button className="icon-btn filled sm" aria-label="Tùy chọn">
            <MoreHorizontal size={17} />
          </button>
        }
      />
    </div>
  );
});
