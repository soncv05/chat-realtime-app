import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// API và Socket.IO đi qua proxy của Vite → cùng origin với trang web:
// cookie đăng nhập gắn theo host (localhost và 127.0.0.1 là hai phiên riêng, tiện test 2 tài khoản)
const target = process.env.VITE_PROXY_TARGET || 'http://localhost:5000'

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    // Chạy trong Docker trên Windows cần polling để hot reload nhận thay đổi file
    watch: { usePolling: process.env.VITE_USE_POLLING === 'true' },
    proxy: {
      '/api': { target, changeOrigin: false },
      '/socket.io': { target, ws: true, changeOrigin: false },
    },
  },
})
