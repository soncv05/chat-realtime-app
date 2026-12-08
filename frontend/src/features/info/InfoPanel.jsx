import { useEffect, useRef, useState } from 'react';
import {
  Archive, ArchiveRestore, Bell, BellOff, Ban, ChevronDown, Crown, FileText, Image as ImageIcon, LogOut, MoreHorizontal,
  Pencil, Search, ShieldCheck, ShieldOff, Trash2, UserMinus, UserPlus, X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '../../api/client.js';
import { Avatar, GroupAvatar } from '../../components/ui/Avatar.jsx';
import { Menu } from '../../components/ui/Menu.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { confirm } from '../../components/ui/confirm.js';
import { conversationTitle, isMuted, otherMembers, peerOf } from '../../lib/conversation.js';
import { formatBytes, formatPresence, formatSeparator } from '../../lib/format.js';
import { sameId } from '../../lib/ids.js';
import { useAuth } from '../../stores/authStore.js';
import { useConversations } from '../../stores/conversationsStore.js';
import { useMessages } from '../../stores/messagesStore.js';
import { usePresence, useUi } from '../../stores/miscStores.js';
import { Lightbox } from '../chat/Lightbox.jsx';
import { MUTE_OPTIONS, deleteConversation, muteUntil, updateSettings } from '../conversations/conversationActions.js';
import { UserPicker } from '../conversations/UserPicker.jsx';
import styles from './Info.module.css';

function Section({ title, children, defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={styles.section}>
      <button className={styles.sectionHead} onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span>{title}</span>
        <ChevronDown size={18} className={open ? styles.rotated : ''} />
      </button>
      {open && <div className={styles.sectionBody}>{children}</div>}
    </section>
  );
}

function Row({ icon, label, onClick, danger, hint }) {
  return (
    <button className={`${styles.row} ${danger ? styles.danger : ''}`} onClick={onClick}>
      <span className={styles.rowIcon}>{icon}</span>
      <span className={styles.rowLabel}>
        {label}
        {hint && <small>{hint}</small>}
      </span>
    </button>
  );
}

const run = async (fn, success) => {
  try {
    await fn();
    if (success) toast.success(success);
  } catch (error) {
    toast.error(error.message);
  }
};

function RenameDialog({ conversation, open, onClose }) {
  const [name, setName] = useState(conversation.name ?? '');
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Đổi tên đoạn chat"
      width={420}
      footer={
        <>
          <button className="btn btn-secondary" onClick={onClose}>
            Hủy
          </button>
          <button
            className="btn btn-primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await run(async () => {
                const updated = await api.updateGroup(conversation.id, { name: name.trim() });
                useConversations.getState().upsert(updated);
                onClose();
              }, 'Đã đổi tên nhóm');
              setBusy(false);
            }}
          >
            Lưu
          </button>
        </>
      }
    >
      <p className="muted" style={{ marginTop: 0, fontSize: 14 }}>Mọi người trong nhóm đều thấy thay đổi này.</p>
      <input className="input" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder="Tên nhóm" autoFocus />
    </Modal>
  );
}

function AddMembersDialog({ conversation, open, onClose }) {
  const [selected, setSelected] = useState([]);
  const [busy, setBusy] = useState(false);
  const close = () => {
    setSelected([]);
    onClose();
  };
  return (
    <Modal
      open={open}
      onClose={close}
      title="Thêm người vào nhóm"
      footer={
        <>
          <button className="btn btn-secondary" onClick={close}>
            Hủy
          </button>
          <button
            className="btn btn-primary"
            disabled={busy || selected.length === 0}
            onClick={async () => {
              setBusy(true);
              await run(async () => {
                const updated = await api.addMembers(conversation.id, selected.map((u) => u.id));
                useConversations.getState().upsert(updated);
                close();
              }, `Đã thêm ${selected.length} người vào nhóm`);
              setBusy(false);
            }}
          >
            Thêm {selected.length > 0 ? `(${selected.length})` : ''}
          </button>
        </>
      }
    >
      <UserPicker selected={selected} onChange={setSelected} excludeIds={conversation.members.map((m) => m.id)} friendsOnly autoFocus={open} />
    </Modal>
  );
}

function SharedMedia({ conversationId }) {
  const [tab, setTab] = useState('media');
  const [loaded, setLoaded] = useState({ tab: null, items: [] });
  const [lightbox, setLightbox] = useState(null);
  // Kết quả gắn với tab đã tải; đổi tab thì coi như đang tải cho đến khi có dữ liệu mới
  const items = loaded.tab === tab ? loaded.items : null;

  useEffect(() => {
    let cancelled = false;
    api
      .conversationAttachments(conversationId, { kind: tab, limit: 30 })
      .then((res) => !cancelled && setLoaded({ tab, items: res.items }))
      .catch(() => !cancelled && setLoaded({ tab, items: [] }));
    return () => {
      cancelled = true;
    };
  }, [conversationId, tab]);

  return (
    <div>
      <div className={styles.tabs}>
        <button className={tab === 'media' ? styles.tabActive : ''} onClick={() => setTab('media')}>
          <ImageIcon size={15} /> File phương tiện
        </button>
        <button className={tab === 'file' ? styles.tabActive : ''} onClick={() => setTab('file')}>
          <FileText size={15} /> File
        </button>
      </div>
      {items === null ? (
        <div className={styles.loading}><div className="spinner" /></div>
      ) : items.length === 0 ? (
        <p className={styles.empty}>{tab === 'media' ? 'Chưa có ảnh hoặc video nào' : 'Chưa có file nào'}</p>
      ) : tab === 'media' ? (
        <div className={styles.grid}>
          {items.map((item, i) => (
            <button key={item.id} onClick={() => setLightbox(i)}>
              {item.kind === 'video' ? <video src={item.url} preload="metadata" muted /> : <img src={item.url} alt={item.name} loading="lazy" />}
            </button>
          ))}
        </div>
      ) : (
        <div className={styles.files}>
          {items.map((item) => (
            <a key={item.id} href={`${item.url}?download=1`} download={item.name} className={styles.fileRow}>
              <FileText size={18} />
              <span>
                <span className="truncate">{item.name}</span>
                <small>{formatBytes(item.sizeBytes)}</small>
              </span>
            </a>
          ))}
        </div>
      )}
      {lightbox !== null && <Lightbox items={items} index={lightbox} onClose={() => setLightbox(null)} />}
    </div>
  );
}

function SearchPanel({ conversationId, onClose }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState({ query: null, items: [] });
  const inputRef = useRef(null);
  const query = q.trim();
  const tooShort = query.length < 2;
  const results = tooShort ? null : found.query === query ? found.items : undefined; // undefined = đang tìm

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (tooShort) return;
    const timer = setTimeout(() => {
      api
        .searchMessages(conversationId, query)
        .then((res) => setFound({ query, items: res.items }))
        .catch(() => setFound({ query, items: [] }));
    }, 300);
    return () => clearTimeout(timer);
  }, [query, tooShort, conversationId]);

  return (
    <div className={styles.searchPanel}>
      <div className={styles.searchHead}>
        <div className="search-box" style={{ flex: 1 }}>
          <Search size={16} />
          <input ref={inputRef} className="input" placeholder="Tìm trong đoạn chat" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <button className="icon-btn sm" onClick={onClose} aria-label="Đóng tìm kiếm">
          <X size={17} />
        </button>
      </div>
      <div className={styles.results}>
        {results === null ? (
          <p className={styles.empty}>Nhập ít nhất 2 ký tự để tìm (không cần dấu).</p>
        ) : results === undefined ? (
          <div className={styles.loading}><div className="spinner" /></div>
        ) : results.length === 0 ? (
          <p className={styles.empty}>Không tìm thấy tin nhắn nào.</p>
        ) : (
          results.map((m) => (
            <button key={m.id} className={styles.result} onClick={() => useMessages.getState().jumpTo(conversationId, m.id)}>
              <Avatar user={m.sender} size={32} />
              <span>
                <strong>{m.sender.fullName}</strong>
                <span className={styles.resultText}>{m.content}</span>
                <small>{formatSeparator(m.createdAt)}</small>
              </span>
            </button>
          ))
        )}
      </div>
    </div>
  );
}

export function InfoPanel({ conversation }) {
  const me = useAuth((s) => s.user);
  const peer = peerOf(conversation, me.id);
  const others = otherMembers(conversation, me.id);
  const presence = usePresence((s) => (peer ? s.byUser[peer.id] : null));
  const onlineMap = usePresence((s) => s.byUser);
  const [renameOpen, setRenameOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const avatarInput = useRef(null);
  const isGroup = conversation.type === 'group';
  const isAdmin = conversation.me.role === 'admin';
  const isRequest = conversation.me.status === 'request';
  const muted = isMuted(conversation);
  const title = conversationTitle(conversation, me.id);

  if (searching) return <SearchPanel conversationId={conversation.id} onClose={() => setSearching(false)} />;

  const changeAvatar = (file) =>
    run(async () => {
      const updated = await api.updateGroup(conversation.id, { avatar: file });
      useConversations.getState().upsert(updated);
    }, 'Đã đổi ảnh nhóm');

  const leave = async () => {
    const ok = await confirm({
      title: 'Rời nhóm?',
      message: 'Bạn sẽ không nhận được tin nhắn từ nhóm này nữa. Thành viên khác có thể thêm bạn lại.',
      confirmText: 'Rời nhóm',
      danger: true,
    });
    if (ok) await run(() => api.leave(conversation.id), 'Bạn đã rời nhóm');
  };

  const toggleBlock = async () => {
    if (conversation.block?.byMe) {
      await run(async () => {
        await api.unblock(peer.id);
        await useConversations.getState().fetchOne(conversation.id);
      }, `Đã bỏ chặn ${peer.fullName}`);
      return;
    }
    const ok = await confirm({
      title: `Chặn ${peer.fullName}?`,
      message: 'Hai bạn sẽ không thể nhắn tin hay gọi cho nhau. Lời mời kết bạn giữa hai bên sẽ bị hủy.',
      confirmText: 'Chặn',
      danger: true,
    });
    if (ok) {
      await run(async () => {
        await api.block(peer.id);
        await useConversations.getState().fetchOne(conversation.id);
      }, `Đã chặn ${peer.fullName}`);
    }
  };

  const memberMenu = (member) => {
    if (!isAdmin || sameId(member.id, me.id)) return null;
    return [
      member.role === 'admin'
        ? { label: 'Gỡ quyền quản trị viên', icon: <ShieldOff size={16} />, onClick: () => run(async () => useConversations.getState().upsert(await api.setRole(conversation.id, member.id, 'member')), 'Đã gỡ quyền quản trị viên') }
        : { label: 'Chỉ định làm quản trị viên', icon: <ShieldCheck size={16} />, onClick: () => run(async () => useConversations.getState().upsert(await api.setRole(conversation.id, member.id, 'admin')), `${member.fullName} đã là quản trị viên`) },
      'divider',
      {
        label: 'Xóa khỏi nhóm',
        icon: <UserMinus size={16} />,
        danger: true,
        onClick: async () => {
          const ok = await confirm({ title: `Xóa ${member.fullName} khỏi nhóm?`, message: 'Người này sẽ không còn xem hay gửi tin nhắn trong nhóm.', confirmText: 'Xóa', danger: true });
          if (ok) await run(() => api.removeMember(conversation.id, member.id), `Đã xóa ${member.fullName} khỏi nhóm`);
        },
      },
    ];
  };

  return (
    <div className={styles.panel}>
      <button className={`icon-btn sm ${styles.close}`} onClick={() => useUi.getState().setInfoOpen(false)} aria-label="Đóng">
        <X size={18} />
      </button>

      <div className={styles.hero}>
        {isGroup ? (
          <GroupAvatar conversation={conversation} members={others} size={84} />
        ) : (
          <Avatar user={peer} size={84} online={presence?.online} />
        )}
        <h3>{title}</h3>
        <span className="muted">
          {isGroup ? `${conversation.members.length} thành viên` : formatPresence(presence) ?? 'Thành viên SonChat'}
        </span>
        {muted && <span className="chip"><BellOff size={12} /> Đã tắt thông báo</span>}
      </div>

      <div className={styles.quick}>
        {!isRequest && (
          <Menu
            align="start"
            items={
              muted
                ? [{ label: 'Bật lại thông báo', icon: <Bell size={16} />, onClick: () => updateSettings(conversation.id, { mutedUntil: null }, 'Đã bật thông báo') }]
                : MUTE_OPTIONS.map(([label, ms]) => ({
                    label,
                    onClick: () => updateSettings(conversation.id, { mutedUntil: muteUntil(ms) }, `Đã tắt thông báo: ${label.toLowerCase()}`),
                  }))
            }
            trigger={
              <span className={styles.quickBtn}>
                <span>{muted ? <BellOff size={18} /> : <Bell size={18} />}</span>
                {muted ? 'Bật âm' : 'Tắt âm'}
              </span>
            }
          />
        )}
        <button className={styles.quickBtn} onClick={() => setSearching(true)}>
          <span>
            <Search size={18} />
          </span>
          Tìm kiếm
        </button>
        {isGroup && (
          <button className={styles.quickBtn} onClick={() => setAddOpen(true)}>
            <span>
              <UserPlus size={18} />
            </span>
            Thêm người
          </button>
        )}
      </div>

      <div className={styles.sections}>
        {isGroup && (
          <Section title="Tùy chỉnh đoạn chat">
            <Row icon={<Pencil size={17} />} label="Đổi tên đoạn chat" onClick={() => setRenameOpen(true)} />
            <Row icon={<ImageIcon size={17} />} label="Thay đổi ảnh" onClick={() => avatarInput.current?.click()} />
            <input
              ref={avatarInput}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) changeAvatar(file);
              }}
            />
          </Section>
        )}

        {isGroup && (
          <Section title={`Thành viên (${conversation.members.length})`} defaultOpen>
            {conversation.members.map((member) => {
              const items = memberMenu(member);
              return (
                <div key={member.id} className={styles.member}>
                  <Avatar user={member} size={36} online={onlineMap[member.id]?.online} />
                  <span className={styles.memberName}>
                    <span className="truncate">{sameId(member.id, me.id) ? `${member.fullName} (Bạn)` : member.fullName}</span>
                    {member.role === 'admin' && (
                      <small>
                        <Crown size={11} /> Quản trị viên
                      </small>
                    )}
                  </span>
                  {items && (
                    <Menu
                      items={items}
                      trigger={
                        <button className="icon-btn sm" aria-label={`Tùy chọn cho ${member.fullName}`}>
                          <MoreHorizontal size={17} />
                        </button>
                      }
                    />
                  )}
                </div>
              );
            })}
            <Row icon={<UserPlus size={17} />} label="Thêm người" onClick={() => setAddOpen(true)} />
          </Section>
        )}

        <Section title="File phương tiện, file">
          <SharedMedia conversationId={conversation.id} />
        </Section>

        <Section title="Quyền riêng tư và hỗ trợ" defaultOpen={!isGroup}>
          {!isRequest &&
            (conversation.me.archived ? (
              <Row icon={<ArchiveRestore size={17} />} label="Bỏ lưu trữ" onClick={() => updateSettings(conversation.id, { archived: false }, 'Đã chuyển về Đoạn chat')} />
            ) : (
              <Row icon={<Archive size={17} />} label="Lưu trữ đoạn chat" hint="Ẩn khỏi danh sách cho đến khi có tin mới" onClick={() => updateSettings(conversation.id, { archived: true }, 'Đã lưu trữ đoạn chat')} />
            ))}
          {!isGroup && peer && (
            <Row icon={<Ban size={17} />} label={conversation.block?.byMe ? `Bỏ chặn ${peer.fullName}` : 'Chặn'} danger={!conversation.block?.byMe} onClick={toggleBlock} />
          )}
          <Row icon={<Trash2 size={17} />} label="Xóa đoạn chat" danger onClick={() => deleteConversation(conversation, title)} />
          {isGroup && <Row icon={<LogOut size={17} />} label="Rời nhóm" danger onClick={leave} />}
        </Section>
      </div>

      {isGroup && <RenameDialog key={`${renameOpen}`} conversation={conversation} open={renameOpen} onClose={() => setRenameOpen(false)} />}
      {isGroup && <AddMembersDialog conversation={conversation} open={addOpen} onClose={() => setAddOpen(false)} />}
    </div>
  );
}
