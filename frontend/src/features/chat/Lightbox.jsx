import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react';
import styles from './Chat.module.css';

// Xem ảnh/video toàn màn hình, chuyển bằng phím mũi tên
export function Lightbox({ items, index: initial, onClose }) {
  const [index, setIndex] = useState(initial);
  const item = items[index];

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft') setIndex((i) => Math.max(0, i - 1));
      if (e.key === 'ArrowRight') setIndex((i) => Math.min(items.length - 1, i + 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [items.length, onClose]);

  return createPortal(
    <div className={styles.lightbox} onClick={onClose}>
      <div className={styles.lightboxBar} onClick={(e) => e.stopPropagation()}>
        <span className="truncate">{item.name}</span>
        <span>
          {index + 1}/{items.length}
        </span>
        <a className="icon-btn" href={`${item.url}?download=1`} download={item.name} aria-label="Tải xuống">
          <Download size={20} />
        </a>
        <button className="icon-btn" onClick={onClose} aria-label="Đóng">
          <X size={22} />
        </button>
      </div>
      <div className={styles.lightboxStage} onClick={(e) => e.stopPropagation()}>
        {item.kind === 'video' ? (
          <video key={item.url} src={item.url} controls autoPlay playsInline />
        ) : (
          <img key={item.url} src={item.url} alt={item.name} />
        )}
      </div>
      {index > 0 && (
        <button className={`${styles.lightboxNav} ${styles.navPrev}`} onClick={(e) => { e.stopPropagation(); setIndex(index - 1); }} aria-label="Ảnh trước">
          <ChevronLeft size={28} />
        </button>
      )}
      {index < items.length - 1 && (
        <button className={`${styles.lightboxNav} ${styles.navNext}`} onClick={(e) => { e.stopPropagation(); setIndex(index + 1); }} aria-label="Ảnh sau">
          <ChevronRight size={28} />
        </button>
      )}
    </div>,
    document.body,
  );
}
