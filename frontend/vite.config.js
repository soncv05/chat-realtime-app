import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Chạy trong Docker trên Windows cần polling để hot reload nhận thay đổi file
    watch: { usePolling: process.env.VITE_USE_POLLING === 'true' },
  },
})
