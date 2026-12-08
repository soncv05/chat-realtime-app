import { memo } from 'react';
import styles from './Avatar.module.css';

const GRADIENTS = [
  ['#60a5fa', '#2563eb'],
  ['#a78bfa', '#7c3aed'],
  ['#f472b6', '#db2777'],
  ['#fb923c', '#ea580c'],
  ['#34d399', '#059669'],
  ['#22d3ee', '#0891b2'],
  ['#facc15', '#ca8a04'],
  ['#f87171', '#dc2626'],
];

const hash = (text) => [...String(text)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

// Tên tiếng Việt: chữ cái đầu của tên (từ cuối cùng)
const initialOf = (name = '') => (name.trim().split(/\s+/).at(-1)?.[0] ?? '?').toUpperCase();

export const Avatar = memo(function Avatar({ user, size = 40, online = false, ring = false, className = '' }) {
  const [from, to] = GRADIENTS[hash(user?.id ?? user?.fullName ?? '') % GRADIENTS.length];
  const dot = Math.max(10, Math.round(size * 0.28));
  return (
    <span className={`${styles.wrap} ${ring ? styles.ring : ''} ${className}`} style={{ width: size, height: size }}>
      {user?.avatarUrl ? (
        <img className={styles.img} src={user.avatarUrl} alt={user.fullName ?? ''} loading="lazy" draggable={false} />
      ) : (
        <span
          className={styles.initial}
          style={{ background: `linear-gradient(135deg, ${from}, ${to})`, fontSize: Math.round(size * 0.42) }}
          aria-label={user?.fullName}
        >
          {initialOf(user?.fullName)}
        </span>
      )}
      {online && <span className={styles.dot} style={{ width: dot, height: dot }} />}
    </span>
  );
});

// Ảnh nhóm: ảnh riêng hoặc 2 avatar chồng nhau
export function GroupAvatar({ conversation, members, size = 40, online = false }) {
  if (conversation.avatarUrl) {
    return <Avatar user={{ id: conversation.id, fullName: conversation.name, avatarUrl: conversation.avatarUrl }} size={size} online={online} />;
  }
  const [a, b] = members;
  const small = Math.round(size * 0.68);
  if (!b) return <Avatar user={a ?? { id: conversation.id, fullName: conversation.name }} size={size} online={online} />;
  return (
    <span className={styles.group} style={{ width: size, height: size }}>
      <Avatar user={b} size={small} className={styles.back} />
      <Avatar user={a} size={small} className={styles.front} />
      {online && <span className={styles.dot} style={{ width: Math.round(size * 0.28), height: Math.round(size * 0.28) }} />}
    </span>
  );
}
