import { useEffect, useRef } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { MessageCircleOff } from 'lucide-react';
import { LogoMark } from '../components/ui/Logo.jsx';
import { ChatView } from '../features/chat/ChatView.jsx';
import { ConversationList } from '../features/conversations/ConversationList.jsx';
import { InfoPanel } from '../features/info/InfoPanel.jsx';
import { FOLDER_PATHS, folderOf } from '../lib/conversation.js';
import { useConversations } from '../stores/conversationsStore.js';
import { useUi } from '../stores/miscStores.js';
import styles from './ChatsPage.module.css';

function EmptyChat() {
  return (
    <div className={styles.empty}>
      <div className={styles.emptyArt}>
        <LogoMark size={72} />
      </div>
      <h2>Chào mừng đến với SonChat</h2>
      <p className="muted">Chọn một đoạn chat bên trái hoặc bắt đầu cuộc trò chuyện mới.</p>
    </div>
  );
}

function MissingChat({ onBack }) {
  return (
    <div className={styles.empty}>
      <MessageCircleOff size={48} className="subtle" />
      <h2>Không tìm thấy cuộc trò chuyện</h2>
      <p className="muted">Có thể bạn đã rời nhóm hoặc cuộc trò chuyện không còn tồn tại.</p>
      <button className="btn btn-secondary" onClick={onBack}>
        Quay lại danh sách
      </button>
    </div>
  );
}

export function ChatsPage({ folder }) {
  const { conversationId } = useParams();
  const navigate = useNavigate();
  const conversation = useConversations((s) => (conversationId ? s.byId[conversationId] : null));
  const missing = useConversations((s) => (conversationId ? s.missing[conversationId] : false));
  const infoOpen = useUi((s) => s.infoOpen);
  // id của hội thoại đang mở mà store đã từng có (để phân biệt "chưa tải" với "vừa bị gỡ")
  const knownId = useRef(null);

  useEffect(() => {
    if (conversation) {
      knownId.current = conversation.id;
      return;
    }
    if (conversationId && knownId.current === conversationId) {
      // Bị xóa khỏi nhóm / rời nhóm / xóa đoạn chat khi đang mở → về danh sách
      knownId.current = null;
      navigate(FOLDER_PATHS[folder], { replace: true });
    } else if (conversationId && !missing) {
      // Mở thẳng URL /t/:id khi hội thoại chưa có trong store
      useConversations.getState().fetchOne(conversationId).catch(() => {});
    }
  }, [conversationId, conversation, missing, folder, navigate]);

  // Hội thoại đổi thư mục (chấp nhận tin nhắn chờ, lưu trữ) → đổi URL cho khớp
  const actualFolder = conversation ? folderOf(conversation) : null;
  useEffect(() => {
    if (conversation && actualFolder !== folder) {
      navigate(`${FOLDER_PATHS[actualFolder]}/${conversation.id}`, { replace: true });
    }
  }, [actualFolder, folder, conversation, navigate]);

  let main;
  if (conversation) main = <ChatView key={conversation.id} conversation={conversation} />;
  else if (missing) main = <MissingChat onBack={() => navigate(FOLDER_PATHS[folder])} />;
  else if (conversationId) main = <div className="center-fill"><div className="spinner" /></div>;
  else main = <EmptyChat />;

  return (
    <div className={`${styles.page} ${conversationId ? styles.hasSelection : ''}`}>
      <aside className={`${styles.panel} ${styles.listPanel}`}>
        <ConversationList folder={folder} selectedId={conversationId} />
      </aside>
      <section className={`${styles.panel} ${styles.chatPanel}`}>{main}</section>
      {conversation && infoOpen && (
        <aside className={`${styles.panel} ${styles.infoPanel}`}>
          <InfoPanel key={conversation.id} conversation={conversation} />
        </aside>
      )}
    </div>
  );
}
