import { defineConfig, loadEnv } from 'vite';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { proxyTargets } from './config/endpoints.js';
import { sessionProxy } from './config/proxy.js';

const clientRoot = fileURLToPath(new URL('.', import.meta.url));
const repositoryRoot = fileURLToPath(new URL('..', import.meta.url));

export default defineConfig(({ mode, command }) => {
  const common = { plugins: [react()], envDir: clientRoot };
  if (command === 'build') return common;
  // Support the existing root .env as well as a dedicated client/.env.
  const env = { ...loadEnv(mode, repositoryRoot, ''), ...loadEnv(mode, clientRoot, ''), ...process.env };
  const targets = proxyTargets(env);
  return {
    ...common,
    // Older development upstreams may not yet return publicBaseUrl.
    define: {
      'import.meta.env.VITE_API_URL': JSON.stringify(env.VITE_API_URL || ''),
    },
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        '/api': sessionProxy(targets.api),
        '/socket.io': sessionProxy(targets.socket, true),
      },
    },
  };
});
