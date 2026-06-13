import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 3000,
    proxy: {
      // Jina 搜索 API 代理 — 解决浏览器 CORS 限制
      '/api/search': {
        target: 'https://s.jina.ai',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/search/, ''),
      },
    },
  },
});
