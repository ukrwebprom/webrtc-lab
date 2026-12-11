import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import ButtonBase from '@mui/material/ButtonBase';
import IconButton from '@mui/material/IconButton';
import SvgIcon from '@mui/material/SvgIcon';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import TextField from '@mui/material/TextField';
import { Photo, contactRequest } from './Contacts.jsx';
import { useDesktopSort } from './useDesktopSort.js';

export function FolderIcon({ highlighted = false }) {
  return <Box sx={{ width: 64, height: 64, display: 'grid', placeItems: 'center', borderRadius: 2, bgcolor: highlighted ? '#e8effb' : 'transparent' }}>
    <SvgIcon sx={{ fontSize: 60, color: highlighted ? '#4678b7' : '#abb8c9' }}><path d="M10 4H2v16h20V6H12l-2-2z" /></SvgIcon>
  </Box>;
}

export function FolderDialog({ folder, revision, onClose, onSnapshot }) {
  const [name, setName] = useState(folder?.name || '');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  async function submit(event) {
    event.preventDefault();
    if (pending || !name.trim()) return;
    setPending(true);
    try {
      onSnapshot(await contactRequest(folder ? `/folders/${folder.id}` : '/folders', {
        method: folder ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: name.trim(), revision }),
      }));
      onClose();
    } catch (err) { if (err.desktop) onSnapshot(err.desktop); setError(err.message); }
    finally { setPending(false); }
  }
  return <Dialog open onClose={() => !pending && onClose()} fullWidth maxWidth="xs" aria-labelledby="folder-title">
    <Box component="form" onSubmit={submit}>
      <DialogTitle id="folder-title">{folder ? 'Rename folder' : 'Create folder'}</DialogTitle>
      <DialogContent>
        <TextField label="Folder name" autoFocus fullWidth size="small" value={name} disabled={pending} sx={{ mt: 1 }}
          onChange={(event) => setName(event.target.value)} slotProps={{ htmlInput: { maxLength: 60 } }} />
        {error && <Box role="alert" sx={{ color: '#b42318', mt: 2 }}>{error}</Box>}
      </DialogContent>
      <DialogActions><Button onClick={onClose} disabled={pending}>Cancel</Button><Button type="submit" disabled={pending || !name.trim()}>{folder ? 'Save' : 'Create'}</Button></DialogActions>
    </Box>
  </Dialog>;
}

export function ContactDesktop({ contacts, folders, revision, onSnapshot, online, callBusy, onCall, onError }) {
  const [folderId, setFolderId] = useState(null);
  const [menu, setMenu] = useState(null);
  const [rename, setRename] = useState(null);
  const [busy, setBusy] = useState(false);
  const opened = folders.find((folder) => folder.id === folderId);
  useEffect(() => { if (folderId !== null && !opened) { setFolderId(null); setMenu(null); } }, [folderId, opened]);
  const scope = opened?.id ?? null;
  const supported = revision !== null && contacts.every((contact) => Number.isSafeInteger(contact.position) && Number.isSafeInteger(contact.itemId));
  const items = [
    ...contacts.filter((contact) => (contact.folderId ?? null) === scope).map((contact) => ({ ...contact, key: `contact:${contact.id}`, type: 'contact' })),
    ...(scope === null ? folders.map((folder) => ({ ...folder, key: `folder:${folder.id}`, itemId: folder.id, type: 'folder' })) : []),
  ].sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || a.itemId - b.itemId);
  const selected = items.find((item) => item.key === menu?.key);
  function failed(error) { if (error.desktop) onSnapshot(error.desktop); onError(error.message); }
  async function change(path, method, body = {}) {
    const result = await contactRequest(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, revision }) });
    if (!result || !Array.isArray(result.folders) || !Number.isSafeInteger(result.revision)) throw new Error('Сервер не поддерживает организацию рабочего стола. Требуется обновление сервера.');
    onSnapshot(result);
  }
  const sorting = useDesktopSort({ items, revision, enabled: supported && online && !busy, scope, onError: failed, save: async (drop) => {
    if (drop.folder) await change(`/${drop.contact.id}/folder`, 'PATCH', { folderId: drop.folder.id });
    else await change('/desktop/order', 'PUT', { folderId: scope, items: drop.order.map((key) => items.find((item) => item.key === key).itemId) });
  } });
  async function menuAction(action) {
    if (busy) return;
    setBusy(true);
    try { await action(); setMenu(null); }
    catch (error) { failed(error); }
    finally { setBusy(false); }
  }
  const artwork = (item, overlay = false) => <>
    {item.type === 'folder' ? <FolderIcon highlighted={!overlay && sorting.drag?.folder?.id === item.id} /> : <Photo contact={item} presence />}
    <Box component="span" title={item.name} className="desktop-name">{item.name}</Box>
  </>;
  return <>
    {!supported && <Box role="alert" sx={{ color: '#60646c', fontSize: 14, mb: 2 }}>Для сортировки и папок требуется обновление сервера.</Box>}
    {opened && <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2, minWidth: 0 }}>
      <Button onClick={() => { setFolderId(null); setMenu(null); }}>← Desktop</Button>
      <Box component="h2" sx={{ m: 0, fontSize: 18, overflowWrap: 'anywhere' }}>{opened.name}</Box>
      <IconButton aria-label={`Folder actions ${opened.name}`} onClick={(event) => setRename(opened)}><SvgIcon><path d="m3 17.25 10.6-10.6 3.75 3.75L6.75 21H3v-3.75zM20.7 7.05l-1.8 1.8-3.75-3.75 1.8-1.8a1 1 0 0 1 1.4 0l2.35 2.35a1 1 0 0 1 0 1.4z" /></SvgIcon></IconButton>
    </Box>}
    <Box ref={sorting.grid} component="ul" aria-label="Contacts" className="desktop-items">
      {items.map((item) => <Box component="li" key={item.key} ref={(node) => { if (node) sorting.nodes.current.set(item.key, node); else sorting.nodes.current.delete(item.key); }}
        data-item-key={item.key} data-position={item.position} className="desktop-item"
        sx={{ order: sorting.ids.indexOf(item.key), opacity: sorting.drag?.item.key === item.key ? 0 : 1 }}>
        <ButtonBase disableRipple {...sorting.handlers(item)} className="desktop-icon"
          aria-label={item.type === 'folder' ? `Open folder ${item.name}` : `${item.name}, ${item.online ? 'Online' : 'Offline'}`}
          aria-haspopup={item.type === 'contact' ? 'menu' : undefined}
          sx={{ touchAction: supported ? 'none' : 'auto', cursor: online && supported ? 'grab' : 'pointer' }}
          onClick={(event) => {
            if (!sorting.clickAllowed(event) || sorting.pending) return;
            if (item.type === 'folder') { setFolderId(item.id); setMenu(null); }
            else setMenu({ key: item.key, anchor: event.currentTarget });
          }}>{artwork(item)}</ButtonBase>
        {item.type === 'folder' && <IconButton size="small" aria-label={`Folder actions ${item.name}`} sx={{ position: 'absolute', top: 0, right: 0 }}
          onClick={(event) => setMenu({ key: item.key, anchor: event.currentTarget })}>
          <SvgIcon fontSize="small"><path d="M12 5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm0 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm0 9a2 2 0 1 0 0 4 2 2 0 0 0 0-4z" /></SvgIcon>
        </IconButton>}
      </Box>)}
    </Box>
    {sorting.drag && createPortal(<Box aria-hidden="true" className="desktop-drag" sx={{ left: sorting.drag.x, top: sorting.drag.y, width: sorting.drag.width }}>
      {artwork(sorting.drag.item, true)}
    </Box>, document.body)}
    <Menu anchorEl={menu?.anchor} open={Boolean(menu && selected)} onClose={() => setMenu(null)}>
      {selected?.type === 'folder' ? [
        <MenuItem key="open" onClick={() => { setFolderId(selected.id); setMenu(null); }}>Open</MenuItem>,
        <MenuItem key="rename" disabled={!online || busy} onClick={() => { setRename(selected); setMenu(null); }}>Rename folder</MenuItem>,
        <MenuItem key="delete" disabled={!online || busy} onClick={() => menuAction(() => change(`/folders/${selected.id}`, 'DELETE'))}>Delete folder</MenuItem>,
      ] : [
        <MenuItem key="call" disabled={!online || !selected?.online || callBusy || busy} onClick={() => { onCall({ id: selected.socketId, name: selected.name }); setMenu(null); }}>Call</MenuItem>,
        scope !== null && <MenuItem key="out" disabled={!online || busy} onClick={() => menuAction(() => change(`/${selected.id}/folder`, 'PATCH', { folderId: null }))}>Move to desktop</MenuItem>,
        <MenuItem key="remove" disabled={!online || busy} onClick={() => menuAction(() => contactRequest(`/${selected.id}`, { method: 'DELETE' }))}>Remove contact</MenuItem>,
      ]}
    </Menu>
    {rename && <FolderDialog folder={rename} revision={revision} onClose={() => setRename(null)} onSnapshot={onSnapshot} />}
  </>;
}
