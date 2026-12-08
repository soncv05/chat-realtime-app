import { Archive, MessageCircle, MessageCircleDashed, Settings, Users } from 'lucide-react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { Avatar } from '../components/ui/Avatar.jsx';
import { LogoMark } from '../components/ui/Logo.jsx';
import { Menu } from '../components/ui/Menu.jsx';
import { useAuth } from '../stores/authStore.js';
import { useConversations } from '../stores/conversationsStore.js';
import { usePeople } from '../stores/miscStores.js';
import { ThemeToggle } from './ThemeToggle.jsx';
import styles from './App.module.css';

function NavItem({ to, icon: Icon, label, badge }) {
  return (
    <NavLink to={to} className={({ isActive }) => `${styles.navItem} ${isActive ? styles.active : ''}`} aria-label={label}>
      <Icon size={22} strokeWidth={2.1} />
      {badge > 0 && <span className={`badge ${styles.badge}`}>{badge > 99 ? '99+' : badge}</span>}
      <span className={styles.tooltip}>{label}</span>
    </NavLink>
  );
}

export function AppLayout() {
  const user = useAuth((s) => s.user);
  const unread = useConversations((s) => s.unread);
  const friendRequests = usePeople((s) => s.requests.received.length);
  const navigate = useNavigate();

  return (
    <div className={styles.layout}>
      <nav className={styles.rail} aria-label="Điều hướng chính">
        <NavLink to="/t" className={styles.logo} aria-label="SonChat">
          <LogoMark size={38} />
        </NavLink>
        <NavItem to="/t" icon={MessageCircle} label="Đoạn chat" badge={unread.inbox} />
        <NavItem to="/people" icon={Users} label="Mọi người" badge={friendRequests} />
        <NavItem to="/requests" icon={MessageCircleDashed} label="Tin nhắn chờ" badge={unread.requests} />
        <NavItem to="/archived" icon={Archive} label="Đã lưu trữ" />
        <div className={styles.spacer} />
        <ThemeToggle className={styles.navItem} />
        <NavItem to="/settings" icon={Settings} label="Cài đặt" />
        <Menu
          align="start"
          className={styles.me}
          trigger={
            <button aria-label="Tài khoản">
              <Avatar user={user} size={40} />
            </button>
          }
          items={[
            { label: user.fullName, icon: <Avatar user={user} size={20} />, onClick: () => navigate('/settings') },
            'divider',
            { label: 'Đăng xuất', danger: true, onClick: () => useAuth.getState().signout() },
          ]}
        />
      </nav>
      <main className={styles.content}>
        <Outlet />
      </main>
    </div>
  );
}
