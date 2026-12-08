import { Moon, Sun } from 'lucide-react';
import { useUi } from '../stores/miscStores.js';
import styles from './App.module.css';

export function ThemeToggle({ className }) {
  const theme = useUi((s) => s.theme);
  const isDark =
    theme === 'dark' || (theme === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  return (
    <button
      className={className}
      onClick={() => useUi.getState().setTheme(isDark ? 'light' : 'dark')}
      aria-label={isDark ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
    >
      {isDark ? <Sun size={21} /> : <Moon size={21} />}
      <span className={styles.tooltip}>{isDark ? 'Giao diện sáng' : 'Giao diện tối'}</span>
    </button>
  );
}
