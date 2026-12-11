import { useEffect, useRef, useState } from 'react';
import Avatar from '@mui/material/Avatar';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import ButtonBase from '@mui/material/ButtonBase';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import TextField from '@mui/material/TextField';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import { apiFetch } from './network.js';

export const initials = (name) => name.trim().split(/\s+/).slice(0, 2).map((part) => [...part][0]).join('').toUpperCase();

async function request(path, options = {}) {
  const response = await apiFetch(`/api/contacts${path}`, options);
  const body = response.status === 204 ? null : await response.json();
  if (!response.ok) throw new Error(body?.error || 'Не удалось выполнить запрос.');
  return body;
}

function Photo({ contact, presence = false }) {
  return <Avatar src={contact.avatarUrl || undefined} alt={contact.name}
    slotProps={{ img: { referrerPolicy: 'no-referrer' } }}
    sx={{ width: 64, height: 64, fontSize: 22, bgcolor: '#f1f3f4', color: '#60646c',
      outline: presence ? `2px solid ${contact.online ? '#2e8b57' : '#c8ccd0'}` : 'none', outlineOffset: 3 }}>
    {initials(contact.name)}
  </Avatar>;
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
    try { setResult(await request(`/search?connectId=${connectId}`, { signal: controller.current.signal })); }
    catch (err) { if (err.name !== 'AbortError') setError(err.message); }
    finally { setPending(false); }
  }

  async function add() {
    if (!result || pending || added) return;
    setPending(true);
    setError('');
    try {
      await request('', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ connectId: result.user.connectId }) });
      onClose();
    } catch (err) { setError(err.message); }
    finally { setPending(false); }
  }

  return (
    <Dialog open onClose={() => { if (!pending) onClose(); }} fullWidth maxWidth="xs" aria-labelledby="add-contact-title">
      <DialogTitle id="add-contact-title">Add contact</DialogTitle>
      <DialogContent>
        <Box component="form" onSubmit={search} sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, pt: 1 }}>
          <TextField label="Connect ID" autoFocus fullWidth size="small" value={connectId} disabled={pending}
            onChange={(event) => { setConnectId(event.target.value); setResult(null); setError(''); }}
            slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 8, autoComplete: 'off' } }} />
          <Button type="submit" disabled={pending || connectId.length !== 8} sx={{ minHeight: 40 }}>Search</Button>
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

export function ContactDesktop({ contacts, online, callBusy, onCall, onError }) {
  const [menu, setMenu] = useState(null);
  const [removing, setRemoving] = useState(false);
  const selected = contacts.find((contact) => contact.id === menu?.id);
  async function remove() {
    if (!selected || removing) return;
    setRemoving(true);
    try {
      await request(`/${selected.id}`, { method: 'DELETE' });
      setMenu(null);
    } catch (err) { onError(err.message); }
    finally { setRemoving(false); }
  }
  return <>
    <Box component="ul" aria-label="Contacts" sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))',
      gap: { xs: '24px 12px', sm: '28px 20px' }, m: 0, p: 0, listStyle: 'none' }}>
      {contacts.map((contact) => (
        <Box component="li" key={contact.id} sx={{ minWidth: 0 }}>
          <ButtonBase aria-label={`${contact.name}, ${contact.online ? 'Online' : 'Offline'}`}
            aria-haspopup="menu" aria-expanded={menu?.id === contact.id}
            onClick={(event) => setMenu({ id: contact.id, anchor: event.currentTarget })}
            sx={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 1.5, px: 0.5, py: 1,
              borderRadius: 1, '&:hover': { bgcolor: '#f7f8f9' }, '&.Mui-focusVisible': { outline: '2px solid #3774ce' } }}>
            <Photo contact={contact} presence />
            <Box component="span" sx={{ fontSize: 14, lineHeight: 1.4, overflowWrap: 'anywhere', maxWidth: '100%' }}>{contact.name}</Box>
          </ButtonBase>
        </Box>
      ))}
    </Box>
    <Menu anchorEl={menu?.anchor} open={Boolean(menu && selected)} onClose={() => setMenu(null)}>
      <MenuItem disabled={!online || !selected?.online || callBusy || removing} onClick={() => {
        onCall({ id: selected.socketId, name: selected.name }); setMenu(null);
      }}>Call</MenuItem>
      <MenuItem disabled={removing || !online} onClick={remove}>Remove contact</MenuItem>
    </Menu>
  </>;
}
