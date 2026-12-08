// Định dạng thời gian / dung lượng bằng tiếng Việt
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEKDAYS = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
const SHORT_WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

const pad = (n) => String(n).padStart(2, '0');
const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const daysBetween = (a, b) => Math.round((startOfDay(b) - startOfDay(a)) / DAY);

export const toDate = (value) => (value instanceof Date ? value : new Date(value));

// Thời gian ngắn ở danh sách hội thoại: "vừa xong", "5 phút", "3 giờ", "T2", "12/03"
export function formatListTime(value) {
  if (!value) return '';
  const d = toDate(value);
  const diff = Date.now() - d.getTime();
  if (diff < MINUTE) return 'vừa xong';
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)} phút`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)} giờ`;
  const days = daysBetween(d, new Date());
  if (days < 7) return SHORT_WEEKDAYS[d.getDay()];
  const now = new Date();
  return d.getFullYear() === now.getFullYear() ? `${pad(d.getDate())}/${pad(d.getMonth() + 1)}` : `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

// Mốc thời gian giữa các nhóm tin: "14:05", "Hôm qua 14:05", "Thứ 2 14:05", "12 thg 3, 14:05"
export function formatSeparator(value) {
  const d = toDate(value);
  const days = daysBetween(d, new Date());
  if (days === 0) return hhmm(d);
  if (days === 1) return `Hôm qua ${hhmm(d)}`;
  if (days < 7) return `${WEEKDAYS[d.getDay()]} ${hhmm(d)}`;
  const now = new Date();
  if (d.getFullYear() === now.getFullYear()) return `${d.getDate()} thg ${d.getMonth() + 1}, ${hhmm(d)}`;
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${hhmm(d)}`;
}

export const formatTime = (value) => hhmm(toDate(value));

export function formatFullDate(value) {
  const d = toDate(value);
  return `${hhmm(d)}, ${WEEKDAYS[d.getDay()]} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

// "Đang hoạt động" / "Hoạt động 5 phút trước"
export function formatPresence(presence) {
  if (!presence) return null;
  if (presence.online) return 'Đang hoạt động';
  if (!presence.lastActiveAt) return null;
  const diff = Date.now() - toDate(presence.lastActiveAt).getTime();
  if (diff < MINUTE) return 'Hoạt động vừa xong';
  if (diff < HOUR) return `Hoạt động ${Math.floor(diff / MINUTE)} phút trước`;
  if (diff < DAY) return `Hoạt động ${Math.floor(diff / HOUR)} giờ trước`;
  if (diff < 7 * DAY) return `Hoạt động ${Math.floor(diff / DAY)} ngày trước`;
  return null;
}

export function formatBytes(bytes) {
  if (!bytes && bytes !== 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function formatDuration(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

export const isSameDay = (a, b) => daysBetween(toDate(a), toDate(b)) === 0;
export const minutesBetween = (a, b) => Math.abs(toDate(b) - toDate(a)) / MINUTE;
