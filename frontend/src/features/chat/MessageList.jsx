import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown } from 'lucide-react';
import { api } from '../../api/client.js';
import { Avatar } from '../../components/ui/Avatar.jsx';
import { formatSeparator, minutesBetween } from '../../lib/format.js';
import { compareIds, sameId } from '../../lib/ids.js';
import { useAuth } from '../../stores/authStore.js';
import { useConversations } from '../../stores/conversationsStore.js';
import { useMessages } from '../../stores/messagesStore.js';
import { useTyping, useUi } from '../../stores/miscStores.js';
import { ChatActions } from './chatContext.js';
import { Lightbox } from './Lightbox.jsx';
import { MessageItem } from './MessageItem.jsx';
import styles from './Chat.module.css';

const GROUP_GAP_MIN = 5; // tin cùng người gửi cách nhau ≤ 5 phút thì gộp nhóm
const SEPARATOR_GAP_MIN = 15; // cách nhau > 15 phút thì hiện mốc thời gian
const NEAR_BOTTOM_PX = 120;

const rowKey = (m) => (m.pending ? `p-${m.clientMessageId}` : `m-${m.id}`);

function buildRows(messages, pending, meId) {
  const all = [
    ...messages,
    ...pending.map((p) => ({ ...p, pending: true, type: p.files.length ? 'media' : 'text', attachments: [], reactions: [] })),
  ];
  const rows = [];
  const continues = (a, b) =>
    a && b && a.type !== 'system' && b.type !== 'system' && sameId(a.sender.id, b.sender.id) && minutesBetween(a.createdAt, b.createdAt) <= GROUP_GAP_MIN;

  all.forEach((m, i) => {
    const prev = all[i - 1];
    const next = all[i + 1];
    const separator = !prev || minutesBetween(prev.createdAt, m.createdAt) > SEPARATOR_GAP_MIN;
    if (separator) rows.push({ kind: 'separator', key: `s-${rowKey(m)}`, date: m.createdAt });
    if (m.type === 'system') {
      rows.push({ kind: 'system', key: rowKey(m), message: m });
      return;
    }
    rows.push({
      kind: 'message',
      key: rowKey(m),
      message: m,
      mine: sameId(m.sender.id, meId),
      first: separator || !continues(prev, m),
      last: !continues(m, next) || minutesBetween(m.createdAt, next.createdAt) > SEPARATOR_GAP_MIN,
    });
  });
  return rows;
}

// Avatar "đã xem" của mỗi thành viên đặt dưới tin mới nhất họ đã đọc
function computeSeen(messages, members, meId) {
  const map = new Map();
  if (messages.length === 0) return map;
  for (const member of members) {
    if (sameId(member.id, meId) || member.status !== 'active') continue;
    const pointer = member.lastReadMessageId;
    if (!pointer || pointer === '0' || compareIds(pointer, messages[0].id) < 0) continue;
    let target = null;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (compareIds(messages[i].id, pointer) <= 0) {
        target = messages[i];
        break;
      }
    }
    if (!target || sameId(target.sender.id, member.id)) continue;
    if (!map.has(target.id)) map.set(target.id, []);
    map.get(target.id).push(member);
  }
  return map;
}

function useDocumentVisible() {
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible');
  useEffect(() => {
    const update = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', update);
    window.addEventListener('focus', update);
    return () => {
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('focus', update);
    };
  }, []);
  return visible;
}

function TypingRow({ users }) {
  if (users.length === 0) return null;
  return (
    <div className={styles.typingRow} aria-live="polite">
      <Avatar user={users[0]} size={28} />
      <div className={styles.typingBubble} title={`${users.map((u) => u.fullName).join(', ')} đang nhập`}>
        <i />
        <i />
        <i />
      </div>
    </div>
  );
}

export function MessageList({ conversation }) {
  const me = useAuth((s) => s.user);
  const thread = useMessages((s) => s.threads[conversation.id]);
  const typingMap = useTyping((s) => s.byConversation[conversation.id]);
  const visible = useDocumentVisible();
  const conversationId = conversation.id;

  const scrollRef = useRef(null);
  const contentRef = useRef(null);
  const atBottomRef = useRef(true);
  const anchorRef = useRef(null);
  const prevFirstId = useRef(undefined);
  const prevLastKey = useRef(undefined);
  const [showJump, setShowJump] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [seenUpTo, setSeenUpTo] = useState(null); // id tin cuối khi người dùng còn ở cuối danh sách
  const [lightbox, setLightbox] = useState(null);

  const ids = thread?.ids;
  const byId = thread?.byId;
  const messages = useMemo(() => (ids ? ids.map((id) => byId[id]).filter(Boolean) : []), [ids, byId]);
  const pending = useMemo(() => thread?.pending ?? [], [thread?.pending]);
  const rows = useMemo(() => buildRows(messages, pending, me.id), [messages, pending, me.id]);
  const seenMap = useMemo(() => computeSeen(messages, conversation.members, me.id), [messages, conversation.members, me.id]);

  // Trạng thái tin cuối của tôi (khi chưa ai xem): đã gửi / đã nhận
  const myLast = useMemo(() => [...messages].reverse().find((m) => sameId(m.sender.id, me.id) && m.type !== 'system'), [messages, me.id]);
  const myLastStatus = useMemo(() => {
    if (!myLast || myLast.deletedAt) return null;
    const seenAfter = [...seenMap.keys()].some((id) => compareIds(id, myLast.id) >= 0);
    if (seenAfter) return null;
    const others = conversation.members.filter((m) => !sameId(m.id, me.id) && m.status === 'active');
    return others.some((m) => compareIds(m.lastDeliveredMessageId ?? '0', myLast.id) >= 0) ? 'delivered' : 'sent';
  }, [myLast, seenMap, conversation.members, me.id]);

  // Store tự dọn chỉ báo hết hạn mỗi giây nên chỉ cần lấy danh sách hiện có
  const typers = useMemo(
    () =>
      Object.keys(typingMap ?? {})
        .filter((id) => !sameId(id, me.id))
        .map((id) => conversation.members.find((m) => sameId(m.id, id)))
        .filter(Boolean),
    [typingMap, conversation.members, me.id],
  );

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    atBottomRef.current = true;
  }, []);

  // Giữ vị trí khi tải tin cũ (prepend); tự cuộn xuống khi có tin mới nếu đang ở cuối
  const firstId = messages[0]?.id;
  const lastRow = rows.at(-1);
  const lastKey = lastRow?.key;
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !thread?.loaded) return;
    if (thread.highlightId) {
      // đang nhảy tới một tin: effect highlight lo việc cuộn
      atBottomRef.current = false;
    } else if (prevFirstId.current === undefined) {
      scrollToBottom();
    } else if (anchorRef.current && firstId !== prevFirstId.current) {
      el.scrollTop = el.scrollHeight - anchorRef.current.height + anchorRef.current.top;
      anchorRef.current = null;
    } else if (lastKey !== prevLastKey.current && prevLastKey.current !== undefined) {
      const mineLast = lastRow?.kind === 'message' && lastRow.mine;
      if (atBottomRef.current || mineLast) scrollToBottom(true);
    }
    prevFirstId.current = firstId;
    prevLastKey.current = lastKey;
  }, [firstId, lastKey, lastRow, thread?.loaded, thread?.highlightId, scrollToBottom]);

  // Ảnh tải xong / đang nhập… làm nội dung cao lên: nếu đang ở cuối thì giữ ở cuối
  useEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    const observer = new ResizeObserver(() => {
      if (atBottomRef.current && !anchorRef.current) scrollToBottom();
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [scrollToBottom]);

  // Nhảy tới tin được chọn (trả lời, tìm kiếm)
  useEffect(() => {
    const id = thread?.highlightId;
    if (!id) return;
    const el = scrollRef.current?.querySelector(`[data-mid="${id}"]`);
    if (el) {
      atBottomRef.current = false;
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      // Nháy nền tin được chọn (thao tác DOM trực tiếp, không cần render lại danh sách)
      el.classList.add(styles.flash);
      setTimeout(() => el.classList.remove(styles.flash), 2200);
      useMessages.getState().clearHighlight(conversationId);
    }
  }, [thread?.highlightId, rows, conversationId]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el || !thread) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    atBottomRef.current = distance < NEAR_BOTTOM_PX;
    setAtBottom(atBottomRef.current);
    setShowJump(distance > 400 || thread.hasMoreAfter);
    if (atBottomRef.current && !thread.hasMoreAfter) setSeenUpTo(messages.at(-1)?.id ?? null);

    if (el.scrollTop < 300 && thread.hasMoreBefore && !thread.loadingOlder) {
      anchorRef.current = { height: el.scrollHeight, top: el.scrollTop };
      useMessages.getState().loadOlder(conversationId);
    }
    if (distance < 300 && thread.hasMoreAfter && !thread.loadingNewer) {
      useMessages.getState().loadNewer(conversationId);
    }
  };

  // Số tin mới của người khác đến khi tôi đang cuộn ở phía trên
  const newCount = useMemo(() => {
    if (atBottom || !seenUpTo) return 0;
    return messages.filter((m) => compareIds(m.id, seenUpTo) > 0 && !sameId(m.sender.id, me.id) && m.type !== 'system').length;
  }, [atBottom, seenUpTo, messages, me.id]);

  const jumpToLatest = async () => {
    if (thread?.hasMoreAfter) {
      prevFirstId.current = undefined;
      await useMessages.getState().loadLatest(conversationId);
    }
    scrollToBottom(true);
    setShowJump(false);
  };

  // Báo cho store biết tôi đang xem cuối hội thoại này (tin mới đến không tính chưa đọc)
  const viewing = Boolean(thread?.loaded && visible && atBottom && !thread?.hasMoreAfter);
  useEffect(() => {
    if (!viewing) return;
    useUi.getState().setViewing(conversationId);
    return () => useUi.getState().setViewing(null);
  }, [viewing, conversationId]);

  // Đánh dấu đã đọc khi đang xem cuối đoạn chat và tab đang hiển thị
  const lastConfirmedId = messages.at(-1)?.id;
  const myReadId = conversation.me.lastReadMessageId;
  useEffect(() => {
    if (!lastConfirmedId || !visible || !atBottom || thread?.hasMoreAfter) return;
    if (compareIds(lastConfirmedId, myReadId ?? '0') <= 0) return;
    const timer = setTimeout(() => {
      useConversations.getState().markReadLocal(conversationId, lastConfirmedId);
      api.markRead(conversationId, lastConfirmedId).catch(() => {});
    }, 250);
    return () => clearTimeout(timer);
  }, [lastConfirmedId, myReadId, visible, atBottom, thread?.hasMoreAfter, conversationId]);

  const actions = useMemo(
    () => ({
      conversationId,
      openMedia: (items, index) => setLightbox({ items, index }),
      jump: (messageId) => useMessages.getState().jumpTo(conversationId, messageId),
    }),
    [conversationId],
  );

  if (!thread?.loaded) {
    return (
      <div className={styles.scroller}>
        {thread?.error ? (
          <div className="center-fill">
            <p className="muted">{thread.error}</p>
            <button className="btn btn-secondary btn-sm" onClick={() => useMessages.getState().loadLatest(conversationId)}>
              Thử lại
            </button>
          </div>
        ) : (
          <div className="center-fill">
            <div className="spinner" />
          </div>
        )}
      </div>
    );
  }

  return (
    <ChatActions.Provider value={actions}>
      <div className={styles.scroller} ref={scrollRef} onScroll={onScroll}>
        <div className={styles.content} ref={contentRef}>
          {thread.loadingOlder && (
            <div className={styles.loadingOlder}>
              <div className="spinner" />
            </div>
          )}
          {!thread.hasMoreBefore && <ConversationIntro conversation={conversation} />}
          {rows.map((row) => {
            if (row.kind === 'separator') {
              return (
                <div key={row.key} className={styles.separator}>
                  {formatSeparator(row.date)}
                </div>
              );
            }
            const message = row.message;
            return (
              <MessageItem
                key={row.key}
                row={row}
                isGroup={conversation.type === 'group'}
                members={conversation.members}
                meId={me.id}
                seenBy={message.id ? seenMap.get(message.id) : undefined}
                status={message.pending ? message.status : myLast && sameId(message.id, myLast.id) ? myLastStatus : null}
              />
            );
          })}
          <TypingRow users={typers} />
        </div>
      </div>

      {(showJump || newCount > 0) && (
        <button className={styles.jump} onClick={jumpToLatest}>
          <ArrowDown size={16} />
          {newCount > 0 ? `${newCount} tin nhắn mới` : 'Tin nhắn mới nhất'}
        </button>
      )}

      {lightbox && <Lightbox items={lightbox.items} index={lightbox.index} onClose={() => setLightbox(null)} />}
    </ChatActions.Provider>
  );
}

function ConversationIntro({ conversation }) {
  const me = useAuth((s) => s.user);
  const others = conversation.members.filter((m) => !sameId(m.id, me.id));
  const subject = conversation.type === 'group' ? conversation.name || 'Nhóm chat' : others[0]?.fullName;
  return (
    <div className={styles.intro}>
      <div className={styles.introAvatars}>
        {others.slice(0, 3).map((m) => (
          <Avatar key={m.id} user={m} size={conversation.type === 'group' ? 56 : 80} />
        ))}
      </div>
      <strong>{subject}</strong>
      <span className="muted">
        {conversation.type === 'group'
          ? `${conversation.members.length} thành viên · Bắt đầu trò chuyện cùng cả nhóm`
          : 'Các bạn đang kết nối trên SonChat. Hãy gửi lời chào 👋'}
      </span>
    </div>
  );
}
