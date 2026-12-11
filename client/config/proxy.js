export function sameOriginRequest(req) {
  const expected = `${req.socket.encrypted ? 'https' : 'http'}://${req.headers.host}`;
  if (req.headers['sec-fetch-site'] === 'cross-site') return false;
  const supplied = req.headers.origin;
  const requiresOrigin = !['GET', 'HEAD', 'OPTIONS'].includes(req.method) || Boolean(req.headers.upgrade);
  return supplied ? supplied === expected : !requiresOrigin;
}

export function sessionProxy(target, websocket = false) {
  const upstream = new URL(target);
  return {
    target,
    changeOrigin: true,
    secure: true,
    ws: websocket,
    cookieDomainRewrite: '',
    // Validate the browser's original Origin BEFORE translating it for the upstream.
    // Vite invokes bypass for both HTTP and WebSocket upgrades.
    bypass(req, res) {
      if (sameOriginRequest(req)) return;
      if (res) {
        res.writeHead(403);
        res.end('Forbidden');
        return req.url;
      }
      return false;
    },
    configure(proxy) {
      const headers = (outgoing, req) => {
        outgoing.setHeader('x-forwarded-proto', upstream.protocol.slice(0, -1));
        outgoing.setHeader('x-forwarded-host', upstream.host);
        if (req.headers.origin) outgoing.setHeader('origin', upstream.origin);
      };
      proxy.on('proxyReq', headers);
      proxy.on('proxyReqWs', headers);
    },
  };
}
