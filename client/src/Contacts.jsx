import { useEffect, useRef, useState } from 'react';
import Avatar from '@mui/material/Avatar';
import Badge from '@mui/material/Badge';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import TextField from '@mui/material/TextField';
import InputAdornment from '@mui/material/InputAdornment';
import IconButton from '@mui/material/IconButton';
import SvgIcon from '@mui/material/SvgIcon';
import { apiFetch } from './network.js';

export const initials = (name) => name.trim().split(/\s+/).slice(0, 2).map((part) => [...part][0]).join('').toUpperCase();

export async function contactRequest(path, options = {}) {
  const response = await apiFetch(`/api/contacts${path}`, options);
  const body = response.status === 204 ? null : response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
  if (response.status === 404 && !body && path.endsWith('/position')) throw new Error('Сервер не поддерживает сохранение расположения. Требуется обновление сервера.');
  if (!response.ok) throw Object.assign(new Error(body?.error || 'Не удалось выполнить запрос.'), { desktop: body?.desktop });
  return body;
}

export function Photo({ contact, presence = false }) {
  const avatar = <Avatar src={contact.avatarUrl || undefined} alt={contact.name}
    variant={presence ? 'rounded' : 'circular'}
    slotProps={{ img: { referrerPolicy: 'no-referrer' } }}
    sx={{ width: 64, height: 64, fontSize: 22, bgcolor: '#f1f3f4', color: '#60646c',
      ...(presence && { width: 80, height: 80, borderRadius: '18px', fontSize: 26 }) }}>
    {initials(contact.name)}
  </Avatar>;
  if (!presence || !contact.online) return avatar;
  return <Badge variant="dot" anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
    sx={{ '& .MuiBadge-dot': { right: 5, bottom: 5, width: 10, height: 10, borderRadius: '50%', bgcolor: '#25965B', outline: '2px solid #fff' } }}>
    {avatar}
  </Badge>;
}

export function AddContactDialog({ onClose, contacts }) {
  const [connectId, setConnectId] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const controller = useRef(null);
  useEffect(() => () => controller.current?.abort(), []);
  const added = result && (result.added || contacts.some((contact) => contact.id === result.user.id));

  async function search(event) {
    event.preventDefault();
    if (pending) return;
    setResult(null);
    setError('');
    if (!/^[1-9]\d{7}$/.test(connectId)) { setError('Введите восьмизначный Connect ID.'); return; }
    setPending(true);
    controller.current = new AbortController();
    try { setResult(await contactRequest(`/search?connectId=${connectId}`, { signal: controller.current.signal })); }
    catch (err) { if (err.name !== 'AbortError') setError(err.message); }
    finally { setPending(false); }
  }

  async function add() {
    if (!result || pending || added) return;
    setPending(true);
    setError('');
    try {
      await contactRequest('', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ connectId: result.user.connectId }) });
      onClose();
    } catch (err) { setError(err.message); }
    finally { setPending(false); }
  }

  return (
    <Dialog open onClose={() => { if (!pending) onClose(); }} fullWidth maxWidth="xs" aria-labelledby="add-contact-title">
      <DialogTitle id="add-contact-title">Add contact</DialogTitle>
      <DialogContent>
        <Box component="form" onSubmit={search} sx={{ pt: 1 }}>
          <TextField label="Connect ID" autoFocus fullWidth size="small" value={connectId} disabled={pending}
            onChange={(event) => { setConnectId(event.target.value.replace(/\D/g, '').slice(0, 8)); setResult(null); setError(''); }}
            slotProps={{
              htmlInput: { inputMode: 'numeric', autoComplete: 'off' },
              input: {
                endAdornment: (
                  <InputAdornment position="end">
                    <IconButton type="submit" aria-label="Search" edge="end" disabled={pending || connectId.length !== 8}>
                      <SvgIcon><path d="M9.5 3a6.5 6.5 0 1 0 3.98 11.64L19.84 21 21 19.84l-6.36-6.36A6.5 6.5 0 0 0 9.5 3zm0 2a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9z" /></SvgIcon>
                    </IconButton>
                  </InputAdornment>
                ),
              },
            }} />
        </Box>
        {error && <Box role="alert" sx={{ color: '#b42318', mt: 2, fontSize: 14 }}>{error}</Box>}
        {result && (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mt: 3 }}>
            <Photo contact={result.user} />
            <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
              <Box sx={{ fontWeight: 600 }}>{result.user.name}</Box>
              <Box sx={{ color: '#60646c', fontSize: 14 }}>{result.user.connectId}</Box>
              {added && <Box role="status" sx={{ color: '#60646c', fontSize: 14 }}>Уже в контактах</Box>}
            </Box>
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={pending}>Cancel</Button>
        <Button onClick={add} disabled={!result || added || pending}>Add</Button>
      </DialogActions>
    </Dialog>
  );
}
