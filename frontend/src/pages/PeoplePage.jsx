import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, MessageCircle, Search, UserCheck, UserMinus, UserPlus, Users, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '../api/client.js';
import { Avatar } from '../components/ui/Avatar.jsx';
import { Menu } from '../components/ui/Menu.jsx';
import { confirm } from '../components/ui/confirm.js';
import { conversationPath } from '../lib/conversation.js';
import { formatListTime, formatPresence } from '../lib/format.js';
import { normalize } from '../lib/text.js';
import { useConversations } from '../stores/conversationsStore.js';
import { usePeople, usePresence } from '../stores/miscStores.js';
import styles from './PeoplePage.module.css';

const TABS = [
  ['friends', 'Bạn bè'],
  ['requests', 'Lời mời'],
  ['discover', 'Tìm bạn'],
];

function useOpenChat() {
  const navigate = useNavigate();
  return async (userId) => {
    try {
      const conversation = await api.openPersonal(userId);
      useConversations.getState().upsert(conversation);
      navigate(conversationPath(conversation));
    } catch (error) {
      toast.error(error.message);
    }
  };
}

const act = async (fn, success) => {
  try {
    await fn();
    if (success) toast.success(success);
    await usePeople.getState().refresh();
  } catch (error) {
    toast.error(error.message);
  }
};

function Friends() {
  const friends = usePeople((s) => s.friends);
  const loaded = usePeople((s) => s.friendsLoaded);
  const presence = usePresence((s) => s.byUser);
  const [q, setQ] = useState('');
  const openChat = useOpenChat();

  useEffect(() => {
    usePeople.getState().loadFriends().catch((e) => toast.error(e.message));
  }, []);
  const ids = friends.map((f) => f.id).join(',');
  useEffect(() => {
    if (ids) usePresence.getState().fetch(ids.split(','));
  }, [ids]);

  const list = useMemo(() => {
    const query = normalize(q);
    return friends
      .filter((f) => !query || normalize(f.fullName).includes(query))
      .sort((a, b) => Number(Boolean(presence[b.id]?.online)) - Number(Boolean(presence[a.id]?.online)));
  }, [friends, q, presence]);

  if (!loaded) return <div className="center-fill"><div className="spinner" /></div>;
  if (friends.length === 0) {
    return (
      <div className={styles.empty}>
        <Users size={40} />
        <strong>Bạn chưa có bạn bè nào</strong>
        <span>Vào tab "Tìm bạn" để kết nối với mọi người trên SonChat.</span>
      </div>
    );
  }

  return (
    <>
      <div className={`search-box ${styles.filter}`}>
        <Search size={17} />
        <input className="input" placeholder={`Tìm trong ${friends.length} bạn bè`} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className={styles.grid}>
        {list.map((f) => {
          const p = presence[f.id];
          return (
            <div key={f.id} className={styles.card}>
              <Avatar user={f} size={64} online={p?.online} />
              <strong className="truncate">{f.fullName}</strong>
              <span className={`${styles.sub} ${p?.online ? styles.online : ''}`}>{formatPresence(p) ?? 'Bạn bè'}</span>
              <div className={styles.cardActions}>
                <button className="btn btn-primary btn-sm" onClick={() => openChat(f.id)}>
                  <MessageCircle size={15} /> Nhắn tin
                </button>
                <Menu
                  items={[
                    {
                      label: 'Hủy kết bạn',
                      icon: <UserMinus size={16} />,
                      danger: true,
                      onClick: async () => {
                        if (await confirm({ title: `Hủy kết bạn với ${f.fullName}?`, message: 'Hai bạn vẫn có thể nhắn tin cho nhau.', confirmText: 'Hủy kết bạn', danger: true })) {
                          act(() => api.unfriend(f.id), 'Đã hủy kết bạn');
                        }
                      },
                    },
                  ]}
                  trigger={<button className="btn btn-secondary btn-sm" aria-label="Tùy chọn">•••</button>}
                />
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

function Requests() {
  const requests = usePeople((s) => s.requests);
  const loaded = usePeople((s) => s.requestsLoaded);

  useEffect(() => {
    usePeople.getState().loadRequests().catch((e) => toast.error(e.message));
  }, []);

  if (!loaded) return <div className="center-fill"><div className="spinner" /></div>;
  return (
    <div className={styles.requestCols}>
      <section>
        <h3>Lời mời kết bạn {requests.received.length > 0 && <span className="badge">{requests.received.length}</span>}</h3>
        {requests.received.length === 0 && <p className={styles.note}>Không có lời mời nào.</p>}
        {requests.received.map((r) => (
          <div key={r.id} className={styles.request}>
            <Avatar user={r.user} size={52} />
            <div className={styles.requestBody}>
              <strong>{r.user.fullName}</strong>
              {r.message && <p>“{r.message}”</p>}
              <small>{formatListTime(r.createdAt)}</small>
              <div className={styles.requestActions}>
                <button className="btn btn-primary btn-sm" onClick={() => act(() => api.acceptFriendRequest(r.id), `Bạn và ${r.user.fullName} đã là bạn bè`)}>
                  <Check size={15} /> Chấp nhận
                </button>
                <button className="btn btn-secondary btn-sm" onClick={() => act(() => api.declineFriendRequest(r.id))}>
                  Xóa
                </button>
              </div>
            </div>
          </div>
        ))}
      </section>
      <section>
        <h3>Đã gửi</h3>
        {requests.sent.length === 0 && <p className={styles.note}>Bạn chưa gửi lời mời nào.</p>}
        {requests.sent.map((r) => (
          <div key={r.id} className={styles.request}>
            <Avatar user={r.user} size={44} />
            <div className={styles.requestBody}>
              <strong>{r.user.fullName}</strong>
              <small>Đã gửi {formatListTime(r.createdAt)}</small>
            </div>
            <button className="btn btn-secondary btn-sm" onClick={() => act(() => api.cancelFriendRequest(r.id), 'Đã hủy lời mời')}>
              <X size={15} /> Hủy
            </button>
          </div>
        ))}
      </section>
    </div>
  );
}

function Discover() {
  const [q, setQ] = useState('');
  const [found, setFound] = useState({ query: null, items: [] });
  const [version, setVersion] = useState(0);
  const openChat = useOpenChat();
  const query = q.trim();
  // null = chưa gõ; giữ kết quả cũ trong lúc chờ kết quả mới để danh sách không nhấp nháy
  const results = query ? found.items : null;

  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api
        .searchUsers(query, controller.signal)
        .then((items) => setFound({ query, items }))
        .catch(() => {});
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, version]);

  const refresh = () => setVersion((v) => v + 1);

  const action = (u) => {
    switch (u.relationship) {
      case 'friend':
        return (
          <button className="btn btn-secondary btn-sm" disabled>
            <UserCheck size={15} /> Bạn bè
          </button>
        );
      case 'request_sent':
        return (
          <button className="btn btn-secondary btn-sm" onClick={() => act(() => api.cancelFriendRequest(u.requestId), 'Đã hủy lời mời').then(refresh)}>
            Hủy lời mời
          </button>
        );
      case 'request_received':
        return (
          <button className="btn btn-primary btn-sm" onClick={() => act(() => api.acceptFriendRequest(u.requestId), `Bạn và ${u.fullName} đã là bạn bè`).then(refresh)}>
            <Check size={15} /> Chấp nhận
          </button>
        );
      default:
        return (
          <button className="btn btn-primary btn-sm" onClick={() => act(() => api.sendFriendRequest(u.id), 'Đã gửi lời mời kết bạn').then(refresh)}>
            <UserPlus size={15} /> Kết bạn
          </button>
        );
    }
  };

  return (
    <>
      <div className={`search-box ${styles.filter}`}>
        <Search size={17} />
        <input className="input" placeholder="Tìm người dùng theo tên hoặc email" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      </div>
      {results === null ? (
        <div className={styles.empty}>
          <Search size={40} />
          <strong>Tìm bạn bè trên SonChat</strong>
          <span>Gõ tên (không cần dấu) hoặc địa chỉ email chính xác.</span>
        </div>
      ) : results.length === 0 ? (
        <p className={styles.note}>Không tìm thấy ai phù hợp.</p>
      ) : (
        <div className={styles.list}>
          {results.map((u) => (
            <div key={u.id} className={styles.request}>
              <Avatar user={u} size={48} />
              <div className={styles.requestBody}>
                <strong>{u.fullName}</strong>
              </div>
              <button className="btn btn-ghost btn-sm" onClick={() => openChat(u.id)}>
                <MessageCircle size={15} /> Nhắn tin
              </button>
              {action(u)}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export function PeoplePage() {
  const [tab, setTab] = useState('friends');
  const received = usePeople((s) => s.requests.received.length);
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1>Mọi người</h1>
        <div className={styles.tabs} role="tablist">
          {TABS.map(([key, label]) => (
            <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? styles.tabActive : ''} onClick={() => setTab(key)}>
              {label}
              {key === 'requests' && received > 0 && <span className="badge">{received}</span>}
            </button>
          ))}
        </div>
      </header>
      <div className={styles.body}>
        {tab === 'friends' && <Friends />}
        {tab === 'requests' && <Requests />}
        {tab === 'discover' && <Discover />}
      </div>
    </div>
  );
}
