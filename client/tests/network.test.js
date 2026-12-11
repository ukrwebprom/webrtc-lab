import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clientEndpoints, proxyTargets } from '../config/endpoints.js';
import { sameOriginRequest } from '../config/proxy.js';

test('environment URLs support cloud, local fallbacks and production builds', () => {
  assert.deepEqual(proxyTargets({}), { api: 'http://localhost:3002', socket: 'http://localhost:3002' });
  assert.deepEqual(proxyTargets({ VITE_API_URL: ' https://connect.example/ ' }), { api: 'https://connect.example', socket: 'https://connect.example' });
  assert.deepEqual(proxyTargets({ VITE_API_URL: 'https://api.example', VITE_SOCKET_URL: 'https://socket.example', API_PROXY_TARGET: 'http://localhost:3103' }), { api: 'https://api.example', socket: 'https://socket.example' });
  assert.deepEqual(clientEndpoints({ DEV: true, VITE_API_URL: 'https://connect.example', VITE_SOCKET_URL: 'https://connect.example' }), { api: '', socket: undefined });
  assert.deepEqual(clientEndpoints({}), { api: '', socket: undefined });
  assert.deepEqual(clientEndpoints({ VITE_API_URL: 'https://connect.example/' }), { api: 'https://connect.example', socket: 'https://connect.example' });
  for (const url of ['https://example.com/api', 'https://user:password@example.com', 'javascript:alert(1)', '[https://example.com](https://example.com)']) {
    assert.throws(() => proxyTargets({ VITE_API_URL: url }));
  }
});

test('proxy validates original browser origin for mutations and WebSocket', () => {
  const req = (method, headers = {}) => ({ method, socket: {}, headers: { host: 'localhost:5173', ...headers } });
  assert.equal(sameOriginRequest(req('GET')), true);
  assert.equal(sameOriginRequest(req('POST')), false);
  assert.equal(sameOriginRequest(req('POST', { origin: 'http://localhost:5173' })), true);
  assert.equal(sameOriginRequest(req('POST', { origin: 'https://evil.example' })), false);
  assert.equal(sameOriginRequest(req('GET', { origin: 'http://localhost:5000' })), false);
  assert.equal(sameOriginRequest(req('GET', { origin: 'null' })), false);
  assert.equal(sameOriginRequest(req('GET', { upgrade: 'websocket' })), false);
  assert.equal(sameOriginRequest(req('GET', { upgrade: 'websocket', origin: 'http://localhost:5173' })), true);
  assert.equal(sameOriginRequest(req('GET', { 'sec-fetch-site': 'cross-site' })), false);
});
