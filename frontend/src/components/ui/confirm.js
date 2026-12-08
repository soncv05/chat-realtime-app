import { create } from 'zustand';

// Hộp xác nhận dạng Promise: if (await confirm({...})) { ... }
export const useConfirmStore = create(() => ({ request: null }));

export function confirm({ title, message, confirmText = 'Xác nhận', cancelText = 'Hủy', danger = false }) {
  return new Promise((resolve) => {
    useConfirmStore.setState({ request: { title, message, confirmText, cancelText, danger, resolve } });
  });
}
