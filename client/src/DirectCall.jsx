import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Avatar, Box, Button, TextField } from '@mui/material';
import { apiFetch } from './network.js';

export const invitation = /^\/call(?:\/|$)/.test(location.pathname);
const number = location.pathname.split('/').slice(2).join('/').replace(/\/$/, '');
const invalid = 'Номер не найден или срок приглашения истёк.';
const validId = id => /^[1-9]\d{7}$/.test(id);

export async function share(user, notice) {
  const url = 'https://connect.pochtenique.com/call/' + user.connectId;
  const text = 'Позвони мне через Connect. Регистрация и установка приложения не нужны.';
  try {
    if (navigator.share) return await navigator.share({ text, url });
    await navigator.clipboard.writeText(url);
    notice('Ссылка на звонок скопирована');
  } catch (error) {
    if (error.name !== 'AbortError') notice('Не удалось отправить приглашение. Ссылка: ' + url);
  }
}

async function lookup(id) {
  if (!validId(id)) throw new Error(invitation ? invalid : 'Введите восьмизначный Connect ID.');
  const response = await apiFetch('/api/call/' + id);
  if (response.status === 409) throw new Error('Нельзя позвонить самому себе.');
  if (response.status === 429) throw new Error('Слишком много запросов. Повторите через минуту.');
  if (response.status === 404) throw new Error(invalid);
  if (!response.ok) throw new Error('Не удалось проверить номер.');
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
  const validateLive = guest || invitation;
  const blocked = disabled || pending || (validateLive && (!name.trim() || !validId(id) || id === user.connectId));
  const queue = useRef(Promise.resolve());
  const saved = useRef(name);
  function save(value) {
    queue.current = queue.current.catch(() => {}).then(async () => {
      if (!guest || saved.current === value) return;
      const response = await apiFetch('/api/auth/name', { method: 'POST', keepalive: true,
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: value }) });
      if (!response.ok) throw new Error('Не удалось сохранить имя.');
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
    if (guest && !name.trim()) return setError('Перед звонком укажите своё имя.');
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

  return <Box component="form" onSubmit={event => { event.preventDefault(); dial(); }} sx={{ display: 'grid', gap: 2, textAlign: 'center', overflowWrap: 'anywhere' }}>
    {target && <>
      <Avatar src={target.avatarUrl} sx={{ mx: 'auto', width: 72, height: 72 }}>{target.name[0]}</Avatar>
      <strong>{target.name}</strong>
      <span>Connect ID · {target.connectId}</span>
    </>}
    {(!invitation || target) && <>
      {(guest || invitation) && <TextField label="Ваше имя" inputRef={nameInput} value={name} disabled={pending}
        slotProps={{ htmlInput: { maxLength: 60, readOnly: !guest } }}
        onChange={event => setName(event.target.value)} />}
      {!invitation && <TextField inputRef={numberInput} label="Connect ID собеседника" value={input}
        slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 24 } }}
        onChange={event => setInput(event.target.value)} />}
      <Button type="submit" variant="contained" disableElevation disabled={blocked}
        sx={validateLive ? {
          transition: 'background-color 150ms ease, color 150ms ease',
          '&.Mui-disabled': { bgcolor: '#D8F1F0', color: '#71999B' },
        } : undefined}>Позвонить</Button>
    </>}
    {error && <Box role="alert" sx={{ color: 'error.main' }}>{error}</Box>}
    {invitation && <>
      <small>Регистрация не требуется</small>
      <Button href="/">На главный экран Connect</Button>
    </>}
  </Box>;
}
