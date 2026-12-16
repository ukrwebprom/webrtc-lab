import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser',
  timeout: 45000,
  workers: 1,
  use: {
    baseURL: 'http://localhost:5174',
    // The five existing fixture accounts have already dismissed setup.
    storageState: { cookies: [], origins: [{ origin: 'http://localhost:5174',
      localStorage: [1, 2, 3, 4, 5].map(id => ({ name: 'connect:setup:' + (10000000 + id), value: '1' })) }] },
    channel: 'chrome',
    permissions: ['microphone'],
    launchOptions: {
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    },
  },
  webServer: [
    { command: 'node tests/browser-server.js', url: 'http://localhost:3103/api/health', env: { PORT: '3103', PUBLIC_BASE_URL: '' } },
    { command: 'npm run dev -- --port 5174 --bypass-lock', url: 'http://localhost:5174', env: { API_PROXY_TARGET: 'http://localhost:3103', VITE_API_URL: '', VITE_SOCKET_URL: '' } },
  ],
});
