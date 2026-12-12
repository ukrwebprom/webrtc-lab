import { useEffect, useState } from 'react';
import Drawer from '@mui/material/Drawer';
import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import Button from '@mui/material/Button';
import { Photo } from './Contacts.jsx';
import { apiFetch } from './network.js';

export function MissedCalls({ onClose, onUpdate, onCall, online, callBusy }) {
  const [calls, setCalls] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const response = await apiFetch('/api/missed-calls');
        if (!response.ok) throw new Error('Не удалось загрузить пропущенные вызовы.');
        const snapshot = await response.json();
        if (!active) return;
        setCalls(snapshot.calls);
        onUpdate(snapshot);
        // Delete only the displayed snapshot, never calls arriving after it.
        for (let index = 0; index < snapshot.calls.length; index += 500) {
          if (!active) return;
          const read = await apiFetch('/api/missed-calls/read', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids: snapshot.calls.slice(index, index + 500).map((call) => call.id) }) });
          if (!read.ok) throw new Error('Не удалось отметить вызовы просмотренными. Откройте панель повторно.');
          const remaining = await read.json();
          if (active) onUpdate(remaining);
        }
      } catch (err) { if (active) setError(err.message); }
    }
    load();
    return () => { active = false; };
  }, []);
  return <Drawer anchor="right" open onClose={onClose}
    slotProps={{ paper: { sx: { width: 360, maxWidth: '100vw', p: 2 }, role: 'dialog', 'aria-labelledby': 'missed-title' } }}>
    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 2 }}>
      <Box component="h2" id="missed-title" sx={{ m: 0, fontSize: 20 }}>Missed calls</Box>
      <IconButton aria-label="Close missed calls" onClick={onClose}>×</IconButton>
    </Box>
    {error && <Box role="alert" sx={{ color: 'error.main', mb: 2 }}>{error}</Box>}
    {calls === null ? <Box>Загрузка…</Box> : calls.length === 0 ? <Box sx={{ color: 'text.secondary' }}>Нет пропущенных вызовов</Box> :
      <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {calls.map((call) => <Box component="li" key={call.id} sx={{ display: 'flex', alignItems: 'center', gap: 1.5, py: 1.5 }}>
          <Photo contact={call} />
          <Box sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
            <Box sx={{ fontWeight: 600 }}>{call.name}</Box>
            <Box component="time" dateTime={new Date(call.createdAt).toISOString()} sx={{ color: 'text.secondary', fontSize: 13 }}>
              {new Date(call.createdAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}
            </Box>
          </Box>
          <Button aria-label={`Call back ${call.name}`} disabled={!online || callBusy}
            onClick={() => { onClose(); onCall({ userId: call.callerId, name: call.name }); }}>Call</Button>
        </Box>)}
      </Box>}
  </Drawer>;
}
