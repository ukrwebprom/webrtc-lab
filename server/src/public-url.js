export function publicOrigin(value, production) {
  const raw = value?.trim();
  if (!raw && !production) return null;
  const invalid = new Error('PUBLIC_BASE_URL must be an HTTPS origin without credentials, path, query or fragment. HTTP is allowed in development only.');
  if (!raw || !/^https?:\/\/[^\s/?#@\\]+\/?$/i.test(raw)) throw invalid;
  const url = URL.parse(raw);
  if (!url || (production && url.protocol !== 'https:')) throw invalid;
  return url.origin;
}
