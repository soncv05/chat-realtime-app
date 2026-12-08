import { useEffect, useMemo, useState } from 'react';
import { Check, Search, X } from 'lucide-react';
import { api } from '../../api/client.js';
import { Avatar } from '../../components/ui/Avatar.jsx';
import { sameId } from '../../lib/ids.js';
import { normalize } from '../../lib/text.js';
import { usePeople } from '../../stores/miscStores.js';
import styles from './Conversations.module.css';

// Chọn nhiều người: rỗng thì hiện bạn bè, gõ thì tìm trên toàn SonChat.
// friendsOnly (thêm thành viên nhóm): chỉ tìm trong danh sách bạn bè, không gọi API tìm toàn hệ thống
export function UserPicker({ selected, onChange, excludeIds = [], friendsOnly = false, autoFocus = true }) {
  const friends = usePeople((s) => s.friends);
  const friendsLoaded = usePeople((s) => s.friendsLoaded);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState({ query: null, items: [] });
  const trimmed = friendsOnly ? '' : query.trim();
  // Kết quả gắn với truy vấn đã tìm; truy vấn mới chưa có kết quả = đang tìm
  const searching = Boolean(trimmed) && found.query !== trimmed;
  const results = trimmed ? (searching ? [] : found.items) : null;

  useEffect(() => {
    if (!friendsLoaded) usePeople.getState().loadFriends().catch(() => {});
  }, [friendsLoaded]);

  // Tìm kiếm có debounce + hủy request cũ
  useEffect(() => {
    if (!trimmed) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api
        .searchUsers(trimmed, controller.signal)
        .then((items) => setFound({ query: trimmed, items }))
        .catch(() => {
          if (!controller.signal.aborted) setFound({ query: trimmed, items: [] });
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed]);

  const isExcluded = (id) => excludeIds.some((x) => sameId(x, id));
  const isSelected = (id) => selected.some((u) => sameId(u.id, id));

  const rows = useMemo(() => {
    if (results) return results.filter((u) => !isExcluded(u.id));
    const q = normalize(query);
    return friends.filter((f) => !isExcluded(f.id) && (!q || normalize(f.fullName).includes(q))).map((f) => ({ ...f, relationship: 'friend' }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results, friends, query, excludeIds]);

  const toggle = (user) =>
    onChange(isSelected(user.id) ? selected.filter((u) => !sameId(u.id, user.id)) : [...selected, { id: user.id, fullName: user.fullName, avatarUrl: user.avatarUrl, relationship: user.relationship }]);

  return (
    <div className={styles.picker}>
      <div className="search-box">
        <Search size={17} />
        <input
          className="input"
          placeholder={friendsOnly ? 'Tìm trong danh sách bạn bè' : 'Tìm theo tên hoặc email'}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoFocus={autoFocus}
        />
      </div>

      {selected.length > 0 && (
        <div className={styles.chips}>
          {selected.map((u) => (
            <span key={u.id} className={styles.chipUser}>
              <Avatar user={u} size={22} />
              {u.fullName}
              <button onClick={() => toggle(u)} aria-label={`Bỏ chọn ${u.fullName}`}>
                <X size={13} />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className={styles.pickList}>
        <div className={styles.pickSection}>{results ? 'Kết quả tìm kiếm' : 'Bạn bè'}</div>
        {searching && rows.length === 0 && (
          <div className={styles.more}>
            <div className="spinner" />
          </div>
        )}
        {!searching && rows.length === 0 && (
          <p className={styles.emptyText}>
            {results
              ? 'Không tìm thấy ai.'
              : !friendsLoaded
                ? 'Đang tải…'
                : query.trim()
                  ? 'Không có bạn bè nào khớp với tên này.'
                  : friendsOnly
                    ? 'Tất cả bạn bè của bạn đã ở trong nhóm.'
                    : 'Bạn chưa có bạn bè nào. Hãy tìm theo tên.'}
          </p>
        )}
        {rows.map((u) => {
          const disabled = friendsOnly && u.relationship !== 'friend';
          const checked = isSelected(u.id);
          return (
            <button key={u.id} className={styles.pickRow} onClick={() => toggle(u)} disabled={disabled}>
              <Avatar user={u} size={40} />
              <span className={styles.pickName}>
                <span className="truncate">{u.fullName}</span>
                {u.relationship !== 'friend' && <small>{disabled ? 'Chỉ thêm được bạn bè' : 'Chưa là bạn bè · tin nhắn sẽ vào mục chờ'}</small>}
              </span>
              <span className={`${styles.check} ${checked ? styles.checked : ''}`}>{checked && <Check size={14} strokeWidth={3} />}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
