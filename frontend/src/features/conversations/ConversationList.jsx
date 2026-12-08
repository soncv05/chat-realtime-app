import { useEffect, useMemo, useRef, useState } from 'react';
import { Archive, Info, MessageCircleDashed, PenSquare, Search, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { conversationTitle, peerOf } from '../../lib/conversation.js';
import { normalize } from '../../lib/text.js';
import { useAuth } from '../../stores/authStore.js';
import { selectFolder, useConversations } from '../../stores/conversationsStore.js';
import { usePresence } from '../../stores/miscStores.js';
import { ConversationItem } from './ConversationItem.jsx';
import { NewChatDialog } from './NewChatDialog.jsx';
import styles from './Conversations.module.css';

const TITLES = { inbox: 'Đoạn chat', requests: 'Tin nhắn chờ', archived: 'Đã lưu trữ' };
const FILTERS = [
  ['all', 'Tất cả'],
  ['unread', 'Chưa đọc'],
  ['groups', 'Nhóm'],
];

function EmptyFolder({ folder, filtered, onNew }) {
  if (filtered) return <p className={styles.emptyText}>Không có đoạn chat nào phù hợp.</p>;
  const content = {
    inbox: {
      icon: <PenSquare size={28} />,
      title: 'Chưa có đoạn chat nào',
      text: 'Hãy nhắn tin cho bạn bè hoặc tạo một nhóm mới.',
      action: (
        <button className="btn btn-primary btn-sm" onClick={onNew}>
          Bắt đầu trò chuyện
        </button>
      ),
    },
    requests: { icon: <MessageCircleDashed size={28} />, title: 'Không có tin nhắn chờ', text: 'Tin nhắn từ người chưa là bạn bè sẽ xuất hiện ở đây.' },
    archived: { icon: <Archive size={28} />, title: 'Chưa lưu trữ đoạn chat nào', text: 'Đoạn chat đã lưu trữ sẽ tự quay lại khi có tin nhắn mới.' },
  }[folder];
  return (
    <div className={styles.emptyFolder}>
      <div className={styles.emptyIcon}>{content.icon}</div>
      <strong>{content.title}</strong>
      <p>{content.text}</p>
      {content.action}
    </div>
  );
}

export function ConversationList({ folder, selectedId }) {
  const me = useAuth((s) => s.user);
  const byId = useConversations((s) => s.byId);
  const folderState = useConversations((s) => s.folders[folder]);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [newChatOpen, setNewChatOpen] = useState(false);
  const scrollRef = useRef(null);

  useEffect(() => {
    useConversations
      .getState()
      .loadFolder(folder)
      .catch((error) => toast.error(error.message));
  }, [folder]);

  const all = useMemo(() => selectFolder(byId, folder), [byId, folder]);

  // Lấy trạng thái online của người trong các chat 1-1 đang hiển thị
  const peerIds = useMemo(() => all.map((c) => peerOf(c, me.id)?.id).filter(Boolean).join(','), [all, me.id]);
  useEffect(() => {
    if (peerIds) usePresence.getState().fetch(peerIds.split(','));
  }, [peerIds]);

  const visible = useMemo(() => {
    const q = normalize(query);
    return all.filter((c) => {
      if (filter === 'unread' && !(c.unreadCount > 0)) return false;
      if (filter === 'groups' && c.type !== 'group') return false;
      return !q || normalize(conversationTitle(c, me.id)).includes(q);
    });
  }, [all, filter, query, me.id]);

  const onScroll = (e) => {
    const el = e.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 200) useConversations.getState().loadMore(folder);
  };

  return (
    <div className={styles.list}>
      <header className={styles.header}>
        <h1>{TITLES[folder]}</h1>
        {folder === 'inbox' && (
          <button className="icon-btn filled" onClick={() => setNewChatOpen(true)} aria-label="Tin nhắn mới" title="Tin nhắn mới">
            <PenSquare size={19} />
          </button>
        )}
      </header>

      <div className={styles.tools}>
        <div className="search-box">
          <Search size={17} />
          <input className="input" placeholder="Tìm kiếm trên SonChat" value={query} onChange={(e) => setQuery(e.target.value)} />
          {query && (
            <button className={`icon-btn sm ${styles.clear}`} onClick={() => setQuery('')} aria-label="Xóa tìm kiếm">
              <X size={15} />
            </button>
          )}
        </div>
        {folder === 'inbox' && (
          <div className={styles.filters} role="tablist">
            {FILTERS.map(([key, label]) => (
              <button
                key={key}
                role="tab"
                aria-selected={filter === key}
                className={`${styles.filter} ${filter === key ? styles.filterActive : ''}`}
                onClick={() => setFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {folder === 'requests' && (
          <div className={styles.note}>
            <Info size={16} />
            <span>Tin nhắn từ người chưa là bạn bè. Họ sẽ không biết bạn đã xem cho đến khi bạn chấp nhận.</span>
          </div>
        )}
      </div>

      <div className={styles.items} ref={scrollRef} onScroll={onScroll}>
        {!folderState.loaded && folderState.loading ? (
          Array.from({ length: 7 }, (_, i) => <div key={i} className={styles.skeleton} />)
        ) : visible.length === 0 ? (
          <EmptyFolder folder={folder} filtered={Boolean(query) || filter !== 'all'} onNew={() => setNewChatOpen(true)} />
        ) : (
          visible.map((c) => <ConversationItem key={c.id} conversation={c} active={c.id === selectedId} />)
        )}
        {folderState.loaded && folderState.loading && <div className={styles.more}><div className="spinner" /></div>}
      </div>

      <NewChatDialog open={newChatOpen} onClose={() => setNewChatOpen(false)} />
    </div>
  );
}
