import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const serverTarget = process.env.API_PROXY_TARGET || 'http://localhost:3002';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: serverTarget, changeOrigin: false },
      '/socket.io': {
        target: serverTarget,
        ws: true,
      },
    },
  },
});
