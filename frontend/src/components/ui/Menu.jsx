import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import styles from './Menu.module.css';

// Menu thả xuống gắn với nút kích hoạt; tự lật lên/sang trái nếu sát mép màn hình.
// items có thể là mảng hoặc hàm (được gọi lúc mở menu — dùng khi mục phụ thuộc thời gian hiện tại)
export function Menu({ trigger, items, align = 'end', className = '' }) {
  const [open, setOpen] = useState(false);
  const [resolvedItems, setResolvedItems] = useState([]);
  const [position, setPosition] = useState(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !menuRef.current) return;
    const t = triggerRef.current.getBoundingClientRect();
    const m = menuRef.current.getBoundingClientRect();
    let left = align === 'end' ? t.right - m.width : t.left;
    left = Math.min(Math.max(8, left), window.innerWidth - m.width - 8);
    let top = t.bottom + 6;
    if (top + m.height > window.innerHeight - 8) top = Math.max(8, t.top - m.height - 6);
    setPosition({ top, left });
  }, [open, align]);

  useEffect(() => {
    if (!open) return;
    const close = (e) => {
      if (menuRef.current?.contains(e.target) || triggerRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    const onScroll = () => setOpen(false);
    document.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onScroll);
    return () => {
      document.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onScroll);
    };
  }, [open]);

  return (
    <>
      <span
        ref={triggerRef}
        className={className}
        onClick={(e) => {
          e.stopPropagation();
          if (!open) setResolvedItems(typeof items === 'function' ? items() : items);
          setOpen(!open);
          setPosition(null);
        }}
      >
        {trigger}
      </span>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            className={styles.menu}
            style={position ? { top: position.top, left: position.left } : { visibility: 'hidden', top: 0, left: 0 }}
            role="menu"
          >
            {(typeof items === 'function' ? resolvedItems : items).filter(Boolean).map((item, i) =>
              item === 'divider' ? (
                <div key={`d${i}`} className={styles.divider} />
              ) : (
                <button
                  key={item.label}
                  role="menuitem"
                  className={`${styles.item} ${item.danger ? styles.danger : ''}`}
                  disabled={item.disabled}
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpen(false);
                    item.onClick?.();
                  }}
                >
                  {item.icon && <span className={styles.icon}>{item.icon}</span>}
                  <span>{item.label}</span>
                </button>
              ),
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
