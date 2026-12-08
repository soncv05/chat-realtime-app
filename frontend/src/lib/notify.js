// Thông báo trình duyệt + badge trên tiêu đề tab
const BASE_TITLE = 'SonChat';

export const notificationPermission = () => (typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);

export async function requestNotificationPermission() {
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.requestPermission();
}

export function setTitleBadge(count) {
  document.title = count > 0 ? `(${count > 99 ? '99+' : count}) ${BASE_TITLE}` : BASE_TITLE;
}

// Chỉ hiện khi tab đang ẩn và đã được cấp quyền
export function showNotification({ title, body, tag, icon, onClick }) {
  if (notificationPermission() !== 'granted' || document.visibilityState === 'visible') return null;
  try {
    const n = new Notification(title, { body, tag, icon: icon || '/favicon.svg', renotify: true });
    n.onclick = () => {
      window.focus();
      onClick?.();
      n.close();
    };
    return n;
  } catch {
    return null;
  }
}
