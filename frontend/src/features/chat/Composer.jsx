import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { FileText, ImagePlus, Paperclip, Pencil, SendHorizontal, Smile, ThumbsUp, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '../../api/client.js';
import { formatBytes } from '../../lib/format.js';
import { sameId } from '../../lib/ids.js';
import { emit } from '../../realtime/socket.js';
import { useAuth } from '../../stores/authStore.js';
import { useChatUi } from '../../stores/chatUiStore.js';
import { useConversations } from '../../stores/conversationsStore.js';
import { useMessages } from '../../stores/messagesStore.js';
import styles from './Chat.module.css';

const MAX_FILES = 10;
const MAX_FILE_SIZE = 25 * 1024 * 1024;
const EMOJIS = '😀 😁 😂 🤣 😊 😍 🥰 😘 😎 🤩 🥳 😇 🙂 😉 😌 😴 🤔 🤗 🤭 😅 😬 🙄 😮 😢 😭 😤 😡 🤯 😱 🥺 👍 👎 👏 🙌 🙏 💪 👋 🤝 ✌️ 👌 ❤️ 🧡 💛 💚 💙 💜 🖤 💯 🔥 ✨ 🎉 🎂 ☕ 🍜 🍻 ⚽ 🚀 💡 ✅ ❌'.split(' ');

const kindOf = (file) => (file.type.startsWith('image/') ? 'image' : file.type.startsWith('video/') ? 'video' : 'file');

export function Composer({ conversation, placeholder, ref }) {
  const conversationId = conversation.id;
  const me = useAuth((s) => s.user);
  const replyTo = useChatUi((s) => s.replyTo[conversationId]);
  const editing = useChatUi((s) => s.editing[conversationId]);
  const text = useChatUi((s) => s.drafts[conversationId] ?? '');
  const [files, setFiles] = useState([]);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const textRef = useRef(null);
  const fileInputRef = useRef(null);
  const typing = useRef({ active: false, last: 0, timer: null });
  const filesRef = useRef(files);
  useEffect(() => {
    filesRef.current = files;
  }, [files]);

  const setText = useCallback((value) => useChatUi.getState().setDraft(conversationId, value), [conversationId]);

  const stopTyping = useCallback(() => {
    clearTimeout(typing.current.timer);
    if (typing.current.active) emit('typing:stop', { conversationId });
    typing.current.active = false;
    typing.current.last = 0;
  }, [conversationId]);

  // Gửi "đang nhập" tối đa mỗi 3 giây; ngừng gõ 4 giây thì báo dừng
  const signalTyping = (value) => {
    if (!value.trim()) return stopTyping();
    const now = Date.now();
    if (now - typing.current.last > 3000) {
      emit('typing:start', { conversationId });
      typing.current.active = true;
      typing.current.last = now;
    }
    clearTimeout(typing.current.timer);
    typing.current.timer = setTimeout(stopTyping, 4000);
  };

  useEffect(
    () => () => {
      stopTyping();
      filesRef.current.forEach((f) => f.previewUrl && URL.revokeObjectURL(f.previewUrl));
    },
    [stopTyping],
  );

  // Ô nhập tự giãn theo nội dung
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);

  useEffect(() => {
    if (editing) {
      setText(editing.content ?? '');
      textRef.current?.focus();
    }
  }, [editing, setText]);

  useEffect(() => {
    if (replyTo) textRef.current?.focus();
  }, [replyTo]);

  const addFiles = useCallback((list) => {
    const accepted = [];
    for (const file of list) {
      if (file.size > MAX_FILE_SIZE) {
        toast.error(`"${file.name}" vượt quá 25 MB`);
        continue;
      }
      accepted.push({ file, kind: kindOf(file), previewUrl: kindOf(file) === 'file' ? null : URL.createObjectURL(file) });
    }
    setFiles((current) => {
      const room = MAX_FILES - current.length;
      if (accepted.length > room) {
        toast.error(`Mỗi tin nhắn tối đa ${MAX_FILES} file`);
        accepted.slice(room).forEach((f) => f.previewUrl && URL.revokeObjectURL(f.previewUrl));
      }
      return [...current, ...accepted.slice(0, Math.max(0, room))];
    });
    textRef.current?.focus();
  }, []);

  useImperativeHandle(ref, () => ({ addFiles }), [addFiles]);

  const removeFile = (index) =>
    setFiles((current) => {
      const target = current[index];
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return current.filter((_, i) => i !== index);
    });

  const cancel = () => {
    if (editing) {
      useChatUi.getState().setEditing(conversationId, null);
      setText('');
    } else if (replyTo) {
      useChatUi.getState().setReplyTo(conversationId, null);
    }
  };

  const submit = async () => {
    const content = text.trim();
    if (editing) {
      if (!content) return;
      const original = editing;
      useChatUi.getState().setEditing(conversationId, null);
      setText('');
      if (content === original.content) return;
      try {
        const update = await api.editMessage(original.id, content);
        useMessages.getState().applyUpdate(update);
        useConversations.getState().applyMessageUpdate(update);
      } catch (error) {
        toast.error(error.message);
      }
      return;
    }

    if (!content && files.length === 0) return;
    const reply = replyTo
      ? {
          id: replyTo.id,
          senderId: replyTo.sender.id,
          senderName: replyTo.sender.fullName,
          type: replyTo.type,
          content: replyTo.content,
          deletedAt: replyTo.deletedAt,
        }
      : null;
    useMessages.getState().send(conversationId, { content, files: files.map((f) => f.file), replyTo: reply });
    files.forEach((f) => f.previewUrl && URL.revokeObjectURL(f.previewUrl));
    setFiles([]);
    setText('');
    useChatUi.getState().setReplyTo(conversationId, null);
    stopTyping();
  };

  const onKeyDown = (e) => {
    // isComposing: đang gõ dấu tiếng Việt (Telex/VNI) thì Enter không gửi
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    } else if (e.key === 'Escape' && (editing || replyTo)) {
      e.preventDefault();
      cancel();
    }
  };

  const onPaste = (e) => {
    const pasted = [...(e.clipboardData?.files ?? [])];
    if (pasted.length > 0) {
      e.preventDefault();
      addFiles(pasted);
    }
  };

  const insertEmoji = (emoji) => {
    const el = textRef.current;
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    const next = text.slice(0, start) + emoji + text.slice(end);
    setText(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + emoji.length, start + emoji.length);
    });
  };

  const hasContent = text.trim().length > 0 || files.length > 0;
  const replyName = replyTo && (sameId(replyTo.sender.id, me.id) ? 'chính mình' : replyTo.sender.fullName);

  return (
    <div className={styles.composerWrap}>
      {(replyTo || editing) && (
        <div className={styles.context}>
          <span className={styles.contextIcon}>{editing ? <Pencil size={15} /> : null}</span>
          <div className={styles.contextBody}>
            <strong>{editing ? 'Đang chỉnh sửa tin nhắn' : `Đang trả lời ${replyName}`}</strong>
            <span className="truncate">
              {(editing ?? replyTo).content || ((editing ?? replyTo).type === 'media' ? 'Ảnh/Video' : 'File đính kèm')}
            </span>
          </div>
          <button className="icon-btn sm" onClick={cancel} aria-label="Hủy">
            <X size={16} />
          </button>
        </div>
      )}

      {files.length > 0 && (
        <div className={styles.attachTray}>
          {files.map((f, i) => (
            <div key={f.previewUrl ?? `${f.file.name}-${i}`} className={styles.attachItem}>
              {f.kind === 'image' ? (
                <img src={f.previewUrl} alt={f.file.name} />
              ) : f.kind === 'video' ? (
                <video src={f.previewUrl} muted />
              ) : (
                <div className={styles.attachFile}>
                  <FileText size={18} />
                  <span className="truncate">{f.file.name}</span>
                  <small>{formatBytes(f.file.size)}</small>
                </div>
              )}
              <button className={styles.attachRemove} onClick={() => removeFile(i)} aria-label={`Bỏ ${f.file.name}`}>
                <X size={12} />
              </button>
            </div>
          ))}
          {files.length < MAX_FILES && (
            <button className={styles.attachAdd} onClick={() => fileInputRef.current?.click()} aria-label="Thêm file">
              <ImagePlus size={20} />
            </button>
          )}
        </div>
      )}

      <div className={styles.composer}>
        {!editing && (
          <>
            <button className="icon-btn brand" onClick={() => fileInputRef.current?.click()} aria-label="Đính kèm file" title="Đính kèm ảnh, video, file">
              <Paperclip size={20} />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                addFiles([...e.target.files]);
                e.target.value = '';
              }}
            />
          </>
        )}

        <div className={styles.inputShell}>
          <textarea
            ref={textRef}
            rows={1}
            value={text}
            placeholder={placeholder}
            onChange={(e) => {
              setText(e.target.value);
              if (!editing) signalTyping(e.target.value);
            }}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            onBlur={stopTyping}
            maxLength={5000}
            aria-label="Soạn tin nhắn"
          />
          <div className={styles.emojiWrap}>
            <button className="icon-btn sm brand" onClick={() => setEmojiOpen((v) => !v)} aria-label="Chọn biểu tượng cảm xúc">
              <Smile size={19} />
            </button>
            {emojiOpen && (
              <div className={styles.emojiPanel} onMouseLeave={() => setEmojiOpen(false)}>
                {EMOJIS.map((emoji) => (
                  <button key={emoji} onClick={() => insertEmoji(emoji)}>
                    {emoji}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {hasContent || editing ? (
          <button className={`icon-btn brand ${styles.send}`} onClick={submit} aria-label={editing ? 'Lưu' : 'Gửi'}>
            <SendHorizontal size={21} />
          </button>
        ) : (
          <button
            className={`icon-btn brand ${styles.send}`}
            onClick={() => useMessages.getState().send(conversationId, { content: '👍' })}
            aria-label="Gửi lượt thích"
          >
            <ThumbsUp size={21} />
          </button>
        )}
      </div>
    </div>
  );
}
