import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Avatar, Box, Button, TextField } from '@mui/material';
import { apiFetch } from './network.js';

export const invitation = /^\/call(?:\/|$)/.test(location.pathname);
const number = location.pathname.split('/').slice(2).join('/').replace(/\/$/, '');
const invalid = 'Connect ID not found or the invitation has expired.';
const validId = id => id === '00000001' || /^[1-9]\d{7}$/.test(id);

export async function share(user, publicBaseUrl, notice) {
  const base = publicBaseUrl || (import.meta.env.DEV && (import.meta.env.VITE_API_URL || location.origin));
  if (!base) return notice('The public invitation URL is not configured.');
  const url = new URL('/call/' + user.connectId, base).href;
  const text = 'Call me on Connect. No sign-up or installation required.';
  try {
    if (navigator.share) return await navigator.share({ text, url });
    await navigator.clipboard.writeText(url);
    notice('Call link copied');
  } catch (error) {
    if (error.name !== 'AbortError') notice('Could not send the invitation. Use this link: ' + url);
  }
}

async function lookup(id) {
  if (!validId(id)) throw new Error(invitation ? invalid : 'Enter an eight-digit Connect ID.');
  const response = await apiFetch('/api/call/' + id);
  if (response.status === 409) throw new Error('You cannot call yourself.');
  if (response.status === 429) throw new Error('Too many requests. Try again in a minute.');
  if (response.status === 404) throw new Error(invalid);
  if (!response.ok) throw new Error('Could not verify this Connect ID.');
  return response.json();
}

export function DirectCall({ user, disabled, start, guestDial, numberInput, nameInput }) {
  const guest = user.type === 'guest';
  const [name, setName] = useState(guest && !user.named ? '' : user.name);
  const [input, setInput] = useState('');
  const [target, setTarget] = useState(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const id = target?.connectId ?? input.replace(/\s/g, '');
  const inline = !guest && !invitation;
  const blocked = disabled || pending || (!inline && !name.trim()) || !validId(id) || id === user.connectId;
  const queue = useRef(Promise.resolve());
  const saved = useRef(name);
  function save(value) {
    queue.current = queue.current.catch(() => {}).then(async () => {
      if (!guest || saved.current === value) return;
      const response = await apiFetch('/api/auth/name', { method: 'POST', keepalive: true,
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: value }) });
      if (!response.ok) throw new Error('Could not save your name.');
      saved.current = value;
    });
    return queue.current;
  }
  useEffect(() => {
    if (!guest) return;
    const timer = setTimeout(() => save(name).catch(err => setError(err.message)), 350);
    return () => clearTimeout(timer);
  }, [name, guest]);

  useEffect(() => {
    if (!invitation) return;
    let active = true;
    lookup(number).then(peer => { if (active) setTarget(peer); })
      .catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, []);

  useImperativeHandle(guest ? guestDial : null, () => dial);
  async function dial(callback) {
    if (pending || disabled || (!callback && blocked)) return;
    if (guest && !name.trim()) return setError('Enter your name before calling.');
    setPending(true);
    setError('');
    try {
      await save(name);
      if (callback) return start(callback);
      const peer = target || await lookup(id);
      start({ ...peer, directId: peer.connectId });
    } catch (err) { setError(err.message); }
    finally { setPending(false); }
  }

  return <Box component="form" onSubmit={event => { event.preventDefault(); dial(); }} sx={{
    display: 'grid', textAlign: 'center', overflowWrap: 'anywhere', gap: inline ? 1.5 : 2,
    ...(inline && {
      gridTemplateColumns: 'minmax(0, 1fr) auto', width: { xs: '100%', sm: 352 }, mx: 'auto',
      px: { xs: 2, sm: 3 }, pt: 2,
    }),
  }}>
    {target && <>
      <Avatar src={target.avatarUrl} sx={{ mx: 'auto', width: 72, height: 72 }}>{target.name[0]}</Avatar>
      <strong>{target.name}</strong>
      <span>Connect ID · {target.connectId}</span>
    </>}
    {(!invitation || target) && <>
      {(guest || invitation) && <TextField label="Your name" inputRef={nameInput} value={name} disabled={pending}
        slotProps={{ htmlInput: { maxLength: 60, readOnly: !guest } }}
        onChange={event => setName(event.target.value)} />}
      {!invitation && <TextField inputRef={numberInput} label="Connect ID to call" value={input}
        size={inline ? 'small' : 'medium'}
        slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 24 } }}
        onChange={event => {
          setInput(event.target.value);
          if (inline) setError('');
        }} />}
      <Button type="submit" variant="contained" disableElevation disabled={blocked}
        sx={{
          transition: 'background-color 150ms ease, color 150ms ease',
          '&.Mui-disabled': { bgcolor: '#D8F1F0', color: '#71999B' },
        }}>Call</Button>
    </>}
    {error && <Box role="alert" sx={{ color: 'error.main', gridColumn: '1 / -1' }}>{error}</Box>}
    {invitation && <>
      <small>No sign-up required</small>
      <Button href="/">Back to Connect</Button>
    </>}
  </Box>;
}
