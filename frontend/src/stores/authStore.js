import { create } from 'zustand';
import { api } from '../api/client.js';
import { resetAllStores } from './reset.js';

export const useAuth = create((set) => ({
  user: null,
  status: 'loading', // loading | authed | guest

  async check() {
    try {
      const user = await api.me();
      set({ user, status: 'authed' });
    } catch {
      set({ user: null, status: 'guest' });
    }
  },

  async signin(body) {
    const user = await api.signin(body);
    set({ user, status: 'authed' });
  },

  async signup(body) {
    const user = await api.signup(body);
    set({ user, status: 'authed' });
  },

  async signout() {
    await api.signout().catch(() => {});
    resetAllStores();
    set({ user: null, status: 'guest' });
  },

  // Phiên hết hạn (API trả 401)
  expire() {
    resetAllStores();
    set({ user: null, status: 'guest' });
  },

  setUser: (user) => set({ user }),
}));

export const meId = () => useAuth.getState().user?.id;
