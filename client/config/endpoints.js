export function origin(value, name) {
  if (!value?.trim()) return '';
  const url = new URL(value.trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`${name} must be an HTTP(S) origin, for example https://connect.pochtenique.com (without /api).`);
  }
  return url.origin;
}

export function proxyTargets(env) {
  const fallback = origin(env.API_PROXY_TARGET, 'API_PROXY_TARGET') || 'http://localhost:3002';
  const api = origin(env.VITE_API_URL, 'VITE_API_URL') || fallback;
  return { api, socket: origin(env.VITE_SOCKET_URL, 'VITE_SOCKET_URL') || api };
}

export function clientEndpoints(env) {
  // Development always goes through Vite to keep the session cookie first-party.
  if (env.DEV) return { api: '', socket: undefined };
  const api = origin(env.VITE_API_URL, 'VITE_API_URL');
  return { api, socket: origin(env.VITE_SOCKET_URL, 'VITE_SOCKET_URL') || api || undefined };
}
