import { useEffect, useRef, useState } from 'react';
import { Bell, Camera, LogOut, Monitor, Moon, Sun } from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '../api/client.js';
import { Avatar } from '../components/ui/Avatar.jsx';
import { notificationPermission, requestNotificationPermission } from '../lib/notify.js';
import { useAuth } from '../stores/authStore.js';
import { useUi } from '../stores/miscStores.js';
import styles from './SettingsPage.module.css';

const THEMES = [
  ['light', 'Sáng', Sun],
  ['dark', 'Tối', Moon],
  ['system', 'Theo hệ thống', Monitor],
];

function Blocked() {
  const [list, setList] = useState(null);
  const load = () => api.blocked().then(setList).catch(() => setList([]));
  useEffect(() => {
    load();
  }, []);
  if (list === null) return <div className="spinner" />;
  if (list.length === 0) return <p className="muted">Bạn chưa chặn ai.</p>;
  return list.map((u) => (
    <div key={u.id} className={styles.blocked}>
      <Avatar user={u} size={36} />
      <span className="truncate">{u.fullName}</span>
      <button
        className="btn btn-secondary btn-sm"
        onClick={async () => {
          try {
            await api.unblock(u.id);
            toast.success(`Đã bỏ chặn ${u.fullName}`);
            load();
          } catch (error) {
            toast.error(error.message);
          }
        }}
      >
        Bỏ chặn
      </button>
    </div>
  ));
}

export function SettingsPage() {
  const user = useAuth((s) => s.user);
  const theme = useUi((s) => s.theme);
  const [name, setName] = useState(user.fullName);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [permission, setPermission] = useState(notificationPermission());
  const fileRef = useRef(null);

  const saveName = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      useAuth.getState().setUser(await api.updateMe({ fullName: name }));
      toast.success('Đã cập nhật họ tên');
    } catch (error) {
      toast.error(error.message);
    } finally {
      setSaving(false);
    }
  };

  const uploadAvatar = async (file) => {
    if (!file) return;
    setUploading(true);
    try {
      useAuth.getState().setUser(await api.updateAvatar(file));
      toast.success('Đã cập nhật ảnh đại diện');
    } catch (error) {
      toast.error(error.message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className={styles.page}>
      <div className={styles.inner}>
        <h1>Cài đặt</h1>

        <section className={styles.card}>
          <div className={styles.profile}>
            <button className={styles.avatarBtn} onClick={() => fileRef.current?.click()} disabled={uploading} aria-label="Đổi ảnh đại diện">
              <Avatar user={user} size={96} />
              <span className={styles.avatarOverlay}>{uploading ? <div className="spinner" /> : <Camera size={22} />}</span>
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              hidden
              onChange={(e) => {
                uploadAvatar(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <div>
              <h2>{user.fullName}</h2>
              <p className="muted">{user.email}</p>
            </div>
          </div>
          <form className={styles.form} onSubmit={saveName}>
            <div className="field">
              <label htmlFor="fullName">Họ và tên</label>
              <input id="fullName" className="input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
            </div>
            <button className="btn btn-primary" disabled={saving || name.trim() === user.fullName || name.trim().length < 2}>
              Lưu thay đổi
            </button>
          </form>
        </section>

        <section className={styles.card}>
          <h3>Giao diện</h3>
          <div className={styles.themes}>
            {THEMES.map(([key, label, Icon]) => (
              <button key={key} className={`${styles.theme} ${theme === key ? styles.themeActive : ''}`} onClick={() => useUi.getState().setTheme(key)}>
                <span className={`${styles.preview} ${styles[`preview_${key}`]}`}>
                  <i />
                  <i />
                </span>
                <span>
                  <Icon size={15} /> {label}
                </span>
              </button>
            ))}
          </div>
        </section>

        <section className={styles.card}>
          <h3>Thông báo</h3>
          <div className={styles.rowBetween}>
            <div>
              <strong>Thông báo trên trình duyệt</strong>
              <p className="muted">Nhận thông báo tin nhắn và cuộc gọi khi bạn đang ở tab khác.</p>
            </div>
            {permission === 'granted' ? (
              <span className="chip">
                <Bell size={12} /> Đã bật
              </span>
            ) : permission === 'denied' ? (
              <span className="muted" style={{ fontSize: 13 }}>Đã chặn trong cài đặt trình duyệt</span>
            ) : permission === 'unsupported' ? (
              <span className="muted" style={{ fontSize: 13 }}>Trình duyệt không hỗ trợ</span>
            ) : (
              <button className="btn btn-primary btn-sm" onClick={async () => setPermission(await requestNotificationPermission())}>
                Bật thông báo
              </button>
            )}
          </div>
        </section>

        <section className={styles.card}>
          <h3>Người đã chặn</h3>
          <Blocked />
        </section>

        <button className="btn btn-danger" onClick={() => useAuth.getState().signout()}>
          <LogOut size={17} /> Đăng xuất
        </button>
      </div>
    </div>
  );
}
