import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proxyTargets } from '../config/endpoints.js';
import { publicOrigin } from '../../server/src/public-url.js';
import { sameOriginRequest } from '../config/proxy.js';

test('development proxy supports cloud and local upstreams', () => {
  assert.deepEqual(proxyTargets({}), { api: 'http://localhost:3002', socket: 'http://localhost:3002' });
  assert.deepEqual(proxyTargets({ VITE_API_URL: ' https://connect.example/ ' }), { api: 'https://connect.example', socket: 'https://connect.example' });
  assert.deepEqual(proxyTargets({ VITE_API_URL: 'https://api.example', VITE_SOCKET_URL: 'https://socket.example', API_PROXY_TARGET: 'http://localhost:3103' }), { api: 'https://api.example', socket: 'https://socket.example' });
  for (const url of ['https://example.com/api', 'https://user:password@example.com', 'javascript:alert(1)', '[https://example.com](https://example.com)']) {
    assert.throws(() => proxyTargets({ VITE_API_URL: url }));
  }
});

test('invitation origin accepts independent deployments and rejects unsafe configuration', () => {
  assert.equal(publicOrigin(' https://independent.example:8443/ ', true), 'https://independent.example:8443');
  assert.equal(publicOrigin('http://localhost:5174', false), 'http://localhost:5174');
  assert.equal(publicOrigin(undefined, false), null);
  for (const url of [undefined, '', 'http://example.org', 'javascript:alert(1)', '//example.org',
    'https://example.org/path', 'https://user@example.org', 'https://example.org?q', 'https://example.org#fragment']) {
    assert.throws(() => publicOrigin(url, true), /PUBLIC_BASE_URL/);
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
