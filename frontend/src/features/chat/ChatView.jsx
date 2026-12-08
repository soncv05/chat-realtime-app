import { useEffect, useRef, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '../../api/client.js';
import { confirm } from '../../components/ui/confirm.js';
import { conversationTitle, peerOf } from '../../lib/conversation.js';
import { useAuth } from '../../stores/authStore.js';
import { useConversations } from '../../stores/conversationsStore.js';
import { useMessages } from '../../stores/messagesStore.js';
import { usePresence } from '../../stores/miscStores.js';
import { ChatHeader } from './ChatHeader.jsx';
import { Composer } from './Composer.jsx';
import { MessageList } from './MessageList.jsx';
import styles from './Chat.module.css';

// Thanh dưới cùng thay cho ô soạn tin khi bị chặn
function BlockedBar({ conversation, peer }) {
  if (conversation.block?.byMe) {
    return (
      <div className={styles.notice}>
        <strong>Bạn đã chặn {peer?.fullName}</strong>
        <span>Bạn sẽ không nhận được tin nhắn hay cuộc gọi từ người này.</span>
        <button
          className="btn btn-secondary btn-sm"
          onClick={async () => {
            try {
              await api.unblock(peer.id);
              await useConversations.getState().fetchOne(conversation.id);
              toast.success(`Đã bỏ chặn ${peer.fullName}`);
            } catch (error) {
              toast.error(error.message);
            }
          }}
        >
          Bỏ chặn
        </button>
      </div>
    );
  }
  return (
    <div className={styles.notice}>
      <strong>Bạn không thể trả lời cuộc trò chuyện này</strong>
      <span>Người này hiện không nhận tin nhắn.</span>
    </div>
  );
}

// Người nhận tin nhắn chờ: Chấp nhận / Xóa / Chặn
function RequestBar({ conversation, peer }) {
  const [busy, setBusy] = useState(false);
  const run = (fn) => async () => {
    setBusy(true);
    try {
      await fn();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.requestBar}>
      <p>
        <strong>{peer?.fullName}</strong> muốn nhắn tin với bạn. Họ sẽ không biết bạn đã xem tin nhắn cho đến khi bạn chấp nhận.
      </p>
      <div className={styles.requestActions}>
        <button
          className="btn btn-danger btn-sm"
          disabled={busy}
          onClick={run(async () => {
            if (!(await confirm({ title: `Chặn ${peer.fullName}?`, message: 'Người này sẽ không thể nhắn tin hay gọi cho bạn.', confirmText: 'Chặn', danger: true }))) return;
            await api.block(peer.id);
            await api.deleteConversation(conversation.id);
            useConversations.getState().remove(conversation.id);
            toast.success(`Đã chặn ${peer.fullName}`);
          })}
        >
          Chặn
        </button>
        <button
          className="btn btn-secondary btn-sm"
          disabled={busy}
          onClick={run(async () => {
            await api.deleteConversation(conversation.id);
            useConversations.getState().remove(conversation.id);
          })}
        >
          Xóa
        </button>
        <button
          className="btn btn-primary btn-sm"
          disabled={busy}
          onClick={run(async () => {
            const updated = await api.acceptRequest(conversation.id);
            useConversations.getState().upsert(updated);
            toast.success('Đã chuyển vào Đoạn chat');
          })}
        >
          Chấp nhận
        </button>
      </div>
    </div>
  );
}

export function ChatView({ conversation }) {
  const me = useAuth((s) => s.user);
  const peer = peerOf(conversation, me.id);
  const composerRef = useRef(null);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);

  const loaded = useMessages((s) => s.threads[conversation.id]?.loaded);
  useEffect(() => {
    if (!loaded) useMessages.getState().loadLatest(conversation.id);
  }, [conversation.id, loaded]);

  const memberKey = conversation.members.map((m) => m.id).join(',');
  useEffect(() => {
    usePresence.getState().fetch(memberKey.split(','));
  }, [memberKey]);

  const blocked = conversation.block?.byMe || conversation.block?.byThem;
  const peerPending = conversation.type === 'personal' && peer?.status === 'request';
  const canCompose = !blocked;

  const onDrop = (e) => {
    e.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    if (canCompose && e.dataTransfer.files?.length) composerRef.current?.addFiles([...e.dataTransfer.files]);
  };

  return (
    <div
      className={styles.chat}
      onDragEnter={(e) => {
        if (!canCompose || !e.dataTransfer.types.includes('Files')) return;
        dragDepth.current += 1;
        setDragging(true);
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragging(false);
      }}
      onDragOver={(e) => canCompose && e.preventDefault()}
      onDrop={onDrop}
    >
      <ChatHeader conversation={conversation} />
      <MessageList conversation={conversation} />

      <div className={styles.footer}>
        {peerPending && (
          <div className={styles.pendingNote}>
            Tin nhắn của bạn đang nằm trong mục tin nhắn chờ của {peer.fullName} cho đến khi họ chấp nhận.
          </div>
        )}
        {conversation.me.status === 'request' && <RequestBar conversation={conversation} peer={peer} />}
        {blocked ? (
          <BlockedBar conversation={conversation} peer={peer} />
        ) : (
          <Composer ref={composerRef} conversation={conversation} placeholder={`Nhắn tin tới ${conversationTitle(conversation, me.id)}…`} />
        )}
      </div>

      {dragging && (
        <div className={styles.dropOverlay}>
          <ImagePlus size={40} />
          <strong>Thả file vào đây để gửi</strong>
        </div>
      )}
    </div>
  );
}
