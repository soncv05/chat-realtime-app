import { useEffect } from 'react';
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { setUnauthenticatedHandler } from '../api/client.js';
import { ConfirmHost } from '../components/ui/Modal.jsx';
import { LogoMark } from '../components/ui/Logo.jsx';
import { CallLayer } from '../features/calls/CallLayer.jsx';
import { AuthPage } from '../pages/AuthPage.jsx';
import { ChatsPage } from '../pages/ChatsPage.jsx';
import { PeoplePage } from '../pages/PeoplePage.jsx';
import { SettingsPage } from '../pages/SettingsPage.jsx';
import { connectSocket, disconnectSocket, setNavigator } from '../realtime/socket.js';
import { useAuth } from '../stores/authStore.js';
import { useConversations } from '../stores/conversationsStore.js';
import { usePeople, useTyping } from '../stores/miscStores.js';
import { setTitleBadge } from '../lib/notify.js';
import { AppLayout } from './AppLayout.jsx';
import styles from './App.module.css';

function Splash() {
  return (
    <div className={styles.splash}>
      <LogoMark size={64} />
      <div className="spinner" />
    </div>
  );
}

// Các tác vụ nền khi đã đăng nhập: socket, badge, dọn chỉ báo đang nhập
function useSession(authed) {
  const navigate = useNavigate();
  const unreadInbox = useConversations((s) => s.unread.inbox);

  useEffect(() => {
    setNavigator(navigate);
  }, [navigate]);

  useEffect(() => {
    if (!authed) return;
    connectSocket();
    useConversations.getState().refreshUnread();
    usePeople.getState().loadRequests().catch(() => {});
    const timer = setInterval(() => useTyping.getState().prune(), 1000);
    return () => {
      clearInterval(timer);
      disconnectSocket();
    };
  }, [authed]);

  useEffect(() => {
    setTitleBadge(authed ? unreadInbox : 0);
  }, [authed, unreadInbox]);
}

export function App() {
  const status = useAuth((s) => s.status);
  const authed = status === 'authed';

  useEffect(() => {
    setUnauthenticatedHandler(() => useAuth.getState().expire());
    useAuth.getState().check();
  }, []);

  useSession(authed);

  if (status === 'loading') return <Splash />;

  return (
    <>
      <Toaster
        position="top-center"
        toastOptions={{
          style: {
            background: 'var(--surface)',
            color: 'var(--text)',
            border: '1px solid var(--border)',
            boxShadow: 'var(--shadow-md)',
            borderRadius: '14px',
            fontSize: '14px',
          },
        }}
      />
      <ConfirmHost />
      {authed ? (
        <>
          <Routes>
            <Route element={<AppLayout />}>
              <Route path="/t/:conversationId?" element={<ChatsPage folder="inbox" />} />
              <Route path="/requests/:conversationId?" element={<ChatsPage folder="requests" />} />
              <Route path="/archived/:conversationId?" element={<ChatsPage folder="archived" />} />
              <Route path="/people" element={<PeoplePage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="*" element={<Navigate to="/t" replace />} />
            </Route>
          </Routes>
          <CallLayer />
        </>
      ) : (
        <Routes>
          <Route path="/signin" element={<AuthPage mode="signin" />} />
          <Route path="/signup" element={<AuthPage mode="signup" />} />
          <Route path="*" element={<Navigate to="/signin" replace />} />
        </Routes>
      )}
    </>
  );
}
