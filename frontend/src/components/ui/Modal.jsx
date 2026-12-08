import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useConfirmStore } from './confirm.js';
import styles from './Modal.module.css';

export function Modal({ open, onClose, title, children, footer, width = 480, closeOnBackdrop = true }) {
  const panelRef = useRef(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  // Chỉ chạy khi mở/đóng (không phụ thuộc onClose, tránh cướp focus khỏi ô nhập mỗi lần render)
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => e.key === 'Escape' && onCloseRef.current?.();
    window.addEventListener('keydown', onKey);
    const previous = document.activeElement;
    if (!panelRef.current?.contains(document.activeElement)) panelRef.current?.focus();
    return () => {
      window.removeEventListener('keydown', onKey);
      previous?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  return createPortal(
    <div className={styles.backdrop} onMouseDown={(e) => closeOnBackdrop && e.target === e.currentTarget && onCloseRef.current?.()}>
      <div className={styles.panel} style={{ maxWidth: width }} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={panelRef}>
        {title && (
          <header className={styles.header}>
            <h2>{title}</h2>
            <button className="icon-btn filled sm" onClick={onClose} aria-label="Đóng">
              <X size={18} />
            </button>
          </header>
        )}
        <div className={styles.body}>{children}</div>
        {footer && <footer className={styles.footer}>{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

// Hiển thị hộp xác nhận do confirm() (confirm.js) yêu cầu
export function ConfirmHost() {
  const request = useConfirmStore((s) => s.request);
  const close = (value) => {
    request?.resolve(value);
    useConfirmStore.setState({ request: null });
  };
  return (
    <Modal
      open={Boolean(request)}
      onClose={() => close(false)}
      title={request?.title}
      width={420}
      footer={
        <>
          <button className="btn btn-secondary" onClick={() => close(false)}>
            {request?.cancelText}
          </button>
          <button className={`btn ${request?.danger ? 'btn-danger' : 'btn-primary'}`} onClick={() => close(true)} autoFocus>
            {request?.confirmText}
          </button>
        </>
      }
    >
      <p className={styles.message}>{request?.message}</p>
    </Modal>
  );
}
