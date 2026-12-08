import { memo, useContext, useState } from 'react';
import { AlertCircle, Copy, CornerUpLeft, Download, FileText, MoreHorizontal, Pencil, Play, RotateCcw, Smile, Trash2, Undo2, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '../../api/client.js';
import { Avatar } from '../../components/ui/Avatar.jsx';
import { confirm } from '../../components/ui/confirm.js';
import { Menu } from '../../components/ui/Menu.jsx';
import { systemText } from '../../lib/conversation.js';
import { formatBytes, formatFullDate } from '../../lib/format.js';
import { sameId } from '../../lib/ids.js';
import { isEmojiOnly, linkify } from '../../lib/text.js';
import { useCalls } from '../../stores/callStore.js';
import { useChatUi } from '../../stores/chatUiStore.js';
import { useMessages } from '../../stores/messagesStore.js';
import { CallMessage } from '../calls/CallMessage.jsx';
import { ChatActions } from './chatContext.js';
import styles from './Chat.module.css';

const QUICK_REACTIONS = ['❤️', '😆', '😮', '😢', '😡', '👍'];
const EDIT_WINDOW_MS = 15 * 60 * 1000;

function Text({ content }) {
  return linkify(content).map((part, i) =>
    part.type === 'link' ? (
      <a key={i} href={part.value} target="_blank" rel="noopener noreferrer">
        {part.value}
      </a>
    ) : (
      <span key={i}>{part.value}</span>
    ),
  );
}

function MediaGrid({ items, onOpen }) {
  const count = items.length;
  const layout = count === 1 ? styles.mediaOne : count === 2 || count === 4 ? styles.mediaTwo : styles.mediaThree;
  return (
    <div className={`${styles.media} ${layout}`}>
      {items.map((item, index) => {
        const ratio = count === 1 && item.width && item.height ? `${item.width} / ${item.height}` : undefined;
        return (
          <button key={item.id ?? item.previewUrl ?? index} className={styles.mediaTile} style={{ aspectRatio: ratio }} onClick={() => onOpen?.(index)}>
            {item.kind === 'video' ? (
              <>
                <video src={item.url ?? item.previewUrl} preload="metadata" muted playsInline />
                <span className={styles.play}>
                  <Play size={20} fill="currentColor" />
                </span>
              </>
            ) : (
              <img src={item.url ?? item.previewUrl} alt={item.name ?? ''} loading="lazy" draggable={false} />
            )}
          </button>
        );
      })}
    </div>
  );
}

function FileCard({ file, mine }) {
  const content = (
    <>
      <span className={styles.fileIcon}>
        <FileText size={20} />
      </span>
      <span className={styles.fileMeta}>
        <span className="truncate">{file.name}</span>
        <small>{formatBytes(file.sizeBytes ?? file.size)}</small>
      </span>
      {file.url && <Download size={17} />}
    </>
  );
  return file.url ? (
    <a className={`${styles.file} ${mine ? styles.fileMine : ''}`} href={`${file.url}?download=1`} download={file.name}>
      {content}
    </a>
  ) : (
    <div className={`${styles.file} ${mine ? styles.fileMine : ''}`}>{content}</div>
  );
}

// "Bạn đã trả lời Lan" / "Lan đã trả lời bạn" / "Lan đã trả lời chính mình"
function ReplyQuote({ replyTo, mine, senderId, senderName, meId, onJump }) {
  const who = mine ? 'Bạn' : senderName;
  const whom = sameId(replyTo.senderId, senderId) ? 'chính mình' : sameId(replyTo.senderId, meId) ? 'bạn' : replyTo.senderName;
  const preview = replyTo.deletedAt
    ? 'Tin nhắn đã bị thu hồi'
    : replyTo.content || (replyTo.type === 'media' ? 'Ảnh/Video' : replyTo.type === 'file' ? 'File đính kèm' : '');
  return (
    <button className={`${styles.quote} ${mine ? styles.quoteMine : ''}`} onClick={onJump}>
      <span className={styles.quoteLabel}>
        <CornerUpLeft size={12} /> {who} đã trả lời {whom}
      </span>
      <span className={styles.quoteText}>{preview}</span>
    </button>
  );
}

function Reactions({ reactions, members, meId, onToggle }) {
  if (reactions.length === 0) return null;
  const groups = new Map();
  for (const r of reactions) {
    if (!groups.has(r.emoji)) groups.set(r.emoji, []);
    groups.get(r.emoji).push(r.userId);
  }
  const nameOf = (id) => (sameId(id, meId) ? 'Bạn' : members.find((m) => sameId(m.id, id))?.fullName ?? 'Ai đó');
  return (
    <div className={styles.reactions}>
      {[...groups.entries()].map(([emoji, userIds]) => {
        const mineReacted = userIds.some((id) => sameId(id, meId));
        return (
          <button
            key={emoji}
            className={`${styles.reaction} ${mineReacted ? styles.reactionMine : ''}`}
            title={userIds.map(nameOf).join(', ')}
            onClick={() => onToggle(emoji, mineReacted)}
          >
            <span>{emoji}</span>
            {userIds.length > 1 && <small>{userIds.length}</small>}
          </button>
        );
      })}
    </div>
  );
}

function StatusMark({ status, seenBy }) {
  if (seenBy?.length) {
    return (
      <div className={styles.seenRow}>
        {seenBy.slice(0, 5).map((m) => (
          <span key={m.id} title={`${m.fullName} đã xem`}>
            <Avatar user={m} size={16} />
          </span>
        ))}
        {seenBy.length > 5 && <small>+{seenBy.length - 5}</small>}
      </div>
    );
  }
  if (!status || status === 'failed') return null;
  const label = { sending: 'Đang gửi', sent: 'Đã gửi', delivered: 'Đã nhận' }[status];
  return <div className={`${styles.statusText} ${status === 'sending' ? styles.sending : ''}`}>{label}</div>;
}

export const MessageItem = memo(function MessageItem({ row, isGroup, members, meId, seenBy, status }) {
  const { conversationId, openMedia, jump } = useContext(ChatActions);
  const [pickerOpen, setPickerOpen] = useState(false);
  const { message, mine, first, last } = row;

  if (row.kind === 'system') {
    const action = message.systemPayload?.action;
    if (action === 'call_ended' || action === 'call_missed') {
      return (
        <div data-mid={message.id}>
          <CallMessage message={message} meId={meId} onCallBack={(mediaType) => useCalls.getState().start(conversationId, mediaType)} />
          {seenBy?.length ? <StatusMark seenBy={seenBy} /> : null}
        </div>
      );
    }
    return (
      <div className={styles.system} data-mid={message.id} title={formatFullDate(message.createdAt)}>
        {systemText(message, meId, members)}
      </div>
    );
  }

  const pending = Boolean(message.pending);
  const deleted = Boolean(message.deletedAt);
  const attachments = pending ? message.localFiles : message.attachments;
  const media = attachments.filter((a) => a.kind === 'image' || a.kind === 'video');
  const files = attachments.filter((a) => a.kind === 'file' || a.kind === 'audio');
  const bigEmoji = !deleted && media.length === 0 && files.length === 0 && isEmojiOnly(message.content);

  const react = async (emoji, alreadyMine) => {
    setPickerOpen(false);
    try {
      const myCurrent = message.reactions.find((r) => sameId(r.userId, meId));
      if (alreadyMine || myCurrent?.emoji === emoji) {
        useMessages.getState().applyReaction({ conversationId, messageId: message.id, userId: meId, emoji: null });
        await api.unreact(message.id);
      } else {
        useMessages.getState().applyReaction({ conversationId, messageId: message.id, userId: meId, emoji });
        await api.react(message.id, emoji);
      }
    } catch (error) {
      toast.error(error.message);
    }
  };

  const unsend = async () => {
    const ok = await confirm({
      title: 'Thu hồi tin nhắn?',
      message: 'Tin nhắn sẽ bị thu hồi với mọi người trong đoạn chat.',
      confirmText: 'Thu hồi',
      danger: true,
    });
    if (!ok) return;
    try {
      const update = await api.deleteMessage(message.id, 'everyone');
      useMessages.getState().applyUpdate(update);
    } catch (error) {
      toast.error(error.message);
    }
  };

  const removeForMe = async () => {
    const ok = await confirm({
      title: 'Gỡ ở phía bạn?',
      message: 'Tin nhắn sẽ bị gỡ khỏi thiết bị của bạn. Những người khác vẫn thấy tin nhắn này.',
      confirmText: 'Gỡ',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.deleteMessage(message.id, 'me');
      useMessages.getState().hide(conversationId, message.id);
    } catch (error) {
      toast.error(error.message);
    }
  };

  // Tính lúc mở menu: "Chỉnh sửa" chỉ hiện trong 15 phút sau khi gửi
  const menuItems = () => [
    mine && !deleted && message.type === 'text' && Date.now() - new Date(message.createdAt).getTime() < EDIT_WINDOW_MS && {
      label: 'Chỉnh sửa',
      icon: <Pencil size={16} />,
      onClick: () => useChatUi.getState().setEditing(conversationId, message),
    },
    message.content && !deleted && {
      label: 'Sao chép',
      icon: <Copy size={16} />,
      onClick: () => navigator.clipboard?.writeText(message.content).then(() => toast.success('Đã sao chép')),
    },
    mine && !deleted && { label: 'Thu hồi với mọi người', icon: <Undo2 size={16} />, onClick: unsend },
    { label: 'Gỡ ở phía bạn', icon: <Trash2 size={16} />, danger: true, onClick: removeForMe },
  ];

  const bubbleClass = [
    styles.bubble,
    mine ? styles.bubbleMine : styles.bubbleOther,
    first ? styles.first : '',
    last ? styles.last : '',
    deleted ? styles.deleted : '',
    bigEmoji ? styles.bigEmoji : '',
  ].join(' ');

  return (
    <div
      className={`${styles.row} ${mine ? styles.rowMine : ''} ${first ? styles.rowFirst : ''} ${pending ? styles.rowPending : ''}`}
      data-mid={message.id ?? undefined}
    >
      {!mine && <div className={styles.avatarSlot}>{last && <Avatar user={message.sender} size={28} />}</div>}

      <div className={styles.stack}>
        {isGroup && !mine && first && <div className={styles.senderName}>{message.sender.fullName}</div>}
        {message.replyTo && !deleted && (
          <ReplyQuote replyTo={message.replyTo} mine={mine} senderId={message.sender.id} senderName={message.sender.fullName} meId={meId} onJump={() => message.replyTo.id && jump(message.replyTo.id)} />
        )}

        <div className={styles.bubbleLine}>
          <div className={styles.bubbleCol} title={pending ? undefined : formatFullDate(message.createdAt)}>
            {deleted ? (
              <div className={bubbleClass}>{mine ? 'Bạn đã thu hồi một tin nhắn' : 'Tin nhắn đã bị thu hồi'}</div>
            ) : (
              <>
                {media.length > 0 && (
                  <MediaGrid items={media} onOpen={pending ? undefined : (index) => openMedia(media, index)} />
                )}
                {files.map((file, i) =>
                  file.kind === 'audio' && file.url ? (
                    <audio key={file.id} className={styles.audio} src={file.url} controls preload="metadata" />
                  ) : (
                    <FileCard key={file.id ?? i} file={file} mine={mine} />
                  ),
                )}
                {message.content && (
                  <div className={bubbleClass}>
                    {bigEmoji ? message.content : <Text content={message.content} />}
                  </div>
                )}
              </>
            )}
            {!pending && <Reactions reactions={message.reactions} members={members} meId={meId} onToggle={(emoji, mineReacted) => react(emoji, mineReacted)} />}
          </div>

          {!pending && !deleted && (
            <div className={styles.actions}>
              <div className={styles.pickerWrap}>
                <button className="icon-btn sm" onClick={() => setPickerOpen((v) => !v)} aria-label="Bày tỏ cảm xúc">
                  <Smile size={17} />
                </button>
                {pickerOpen && (
                  <div className={`${styles.picker} ${mine ? styles.pickerMine : ''}`} onMouseLeave={() => setPickerOpen(false)}>
                    {QUICK_REACTIONS.map((emoji) => (
                      <button key={emoji} onClick={() => react(emoji, false)} aria-label={`Thả ${emoji}`}>
                        {emoji}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button className="icon-btn sm" onClick={() => useChatUi.getState().setReplyTo(conversationId, message)} aria-label="Trả lời">
                <CornerUpLeft size={17} />
              </button>
              <Menu
                align={mine ? 'end' : 'start'}
                items={menuItems}
                trigger={
                  <button className="icon-btn sm" aria-label="Xem thêm">
                    <MoreHorizontal size={17} />
                  </button>
                }
              />
            </div>
          )}
          {!pending && deleted && (
            <div className={styles.actions}>
              <button className="icon-btn sm" onClick={removeForMe} aria-label="Gỡ ở phía bạn">
                <Trash2 size={16} />
              </button>
            </div>
          )}
        </div>

        {message.editedAt && !deleted && <div className={styles.edited}>Đã chỉnh sửa</div>}

        {pending && message.status === 'sending' && message.files.length > 0 && message.progress < 1 && (
          <div className={styles.progress}>
            <span style={{ width: `${Math.round(message.progress * 100)}%` }} />
          </div>
        )}
        {pending && message.status === 'failed' && (
          <div className={styles.failed}>
            <AlertCircle size={14} />
            <span>{message.error || 'Không gửi được'}</span>
            <button onClick={() => useMessages.getState().retry(conversationId, message.clientMessageId)}>
              <RotateCcw size={13} /> Thử lại
            </button>
            <button onClick={() => useMessages.getState().discard(conversationId, message.clientMessageId)}>
              <X size={13} /> Bỏ
            </button>
          </div>
        )}
        {mine && <StatusMark status={status} seenBy={seenBy} />}
        {!mine && seenBy?.length ? <StatusMark seenBy={seenBy} /> : null}
      </div>
    </div>
  );
});
