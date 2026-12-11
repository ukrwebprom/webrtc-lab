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
import InputAdornment from '@mui/material/InputAdornment';
import IconButton from '@mui/material/IconButton';
import SvgIcon from '@mui/material/SvgIcon';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import { apiFetch } from './network.js';
import { useContactDrag } from './useContactDrag.js';
import { contactPositions } from './contactPositions.js';
import { GRID_COLUMNS, MAX_ROWS, CELL_WIDTH, CELL_HEIGHT } from '../../shared/contact-grid.js';

export const initials = (name) => name.trim().split(/\s+/).slice(0, 2).map((part) => [...part][0]).join('').toUpperCase();

async function request(path, options = {}) {
  const response = await apiFetch(`/api/contacts${path}`, options);
  const body = response.status === 204 ? null : response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
  if (response.status === 404 && !body && path.endsWith('/position')) throw new Error('Сервер не поддерживает сохранение расположения. Требуется обновление сервера.');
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

export function ContactDesktop({ contacts: savedContacts, online, callBusy, onCall, onError, onPosition }) {
  const { contacts, supported } = contactPositions(savedContacts);
  const [menu, setMenu] = useState(null);
  const [removing, setRemoving] = useState(false);
  const selected = contacts.find((contact) => contact.id === menu?.id);
  const rows = Math.min(MAX_ROWS, Math.max(6, ...contacts.map((contact) => contact.row + 2)));
  const movement = useContactDrag({ contacts, rows, online: online && supported, onError, move: async ({ id, column, row }) => {
    const result = await request(`/${id}/position`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ column, row }) });
    if (result?.column !== column || result?.row !== row) throw new Error('Сервер не подтвердил сохранение расположения. Обновите страницу или сервер.');
    onPosition(id, { column, row });
  } });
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
    {!supported && <Box role="alert" sx={{ color: '#60646c', fontSize: 14, mb: 2 }}>
      Сервер не передал корректные позиции контактов. Перемещение недоступно до обновления сервера.
    </Box>}
    <Box ref={movement.viewport} onScroll={movement.onScroll} className="contact-viewport" tabIndex={0} aria-label="Рабочий стол контактов">
    <Box component="ul" aria-label="Contacts" sx={{ position: 'relative', width: GRID_COLUMNS * CELL_WIDTH,
      height: rows * CELL_HEIGHT, m: 0, p: 0, listStyle: 'none' }}>
      {movement.drag?.inside && <Box aria-hidden="true" sx={{ position: 'absolute', pointerEvents: 'none',
        left: movement.drag.column * CELL_WIDTH, top: movement.drag.row * CELL_HEIGHT, width: CELL_WIDTH, height: CELL_HEIGHT,
        bgcolor: movement.drag.valid ? '#edf4ff' : '#fff1f0', borderRadius: 1, outline: `1px solid ${movement.drag.valid ? '#adc6ef' : '#e8aaa4'}` }} />}
      {contacts.map((contact) => {
        const position = movement.saving?.id === contact.id ? movement.saving : contact;
        const dragging = movement.drag?.id === contact.id;
        return <Box component="li" key={contact.id} data-contact-id={contact.id} data-column={position.column} data-row={position.row}
          sx={{ position: 'absolute', left: position.column * CELL_WIDTH, top: position.row * CELL_HEIGHT,
            width: CELL_WIDTH, height: CELL_HEIGHT, zIndex: dragging ? 1 : 0,
            transform: dragging ? `translate(${movement.drag.dx}px, ${movement.drag.dy}px)` : undefined }}>
          <ButtonBase disableRipple aria-label={`${contact.name}, ${contact.online ? 'Online' : 'Offline'}`}
            {...movement.handlers(contact)}
            aria-haspopup="menu" aria-expanded={menu?.id === contact.id}
            onClick={(event) => { if (movement.clickAllowed()) setMenu({ id: contact.id, anchor: event.currentTarget }); }}
            sx={{ width: '100%', height: '100%', display: 'flex', justifyContent: 'flex-start', flexDirection: 'column', gap: 1.5, px: 0.5, py: 1,
              touchAction: supported ? 'none' : 'auto', userSelect: 'none', cursor: dragging ? 'grabbing' : supported && online ? 'grab' : 'pointer',
              borderRadius: 1, '&:hover': { bgcolor: '#f7f8f9' }, '&.Mui-focusVisible': { outline: '2px solid #3774ce' } }}>
            <Photo contact={contact} presence />
            <Box component="span" title={contact.name} sx={{ fontSize: 14, lineHeight: 1.4, overflowWrap: 'anywhere', maxWidth: '100%',
              display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{contact.name}</Box>
          </ButtonBase>
        </Box>;
      })}
    </Box>
    </Box>
    <Menu anchorEl={menu?.anchor} open={Boolean(menu && selected)} onClose={() => setMenu(null)}>
      <MenuItem disabled={!online || !selected?.online || callBusy || removing} onClick={() => {
        onCall({ id: selected.socketId, name: selected.name }); setMenu(null);
      }}>Call</MenuItem>
      <MenuItem disabled={removing || !online} onClick={remove}>Remove contact</MenuItem>
    </Menu>
  </>;
}
