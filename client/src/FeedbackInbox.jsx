import { useState } from 'react';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, List,
  ListItemButton, MenuItem, Pagination, Stack, TextField, Typography } from '@mui/material';
import { categories, statuses } from './feedback.js';
import { apiFetch } from './network.js';

const date = value => new Date(value).toLocaleString('ru-RU', { timeZone: 'Europe/Kyiv' });
const permissions = { granted: 'Разрешены', denied: 'Запрещены', default: 'Не выбрано', unavailable: 'Недоступно' };
const readable = value => value === 'unknown' ? 'Не определено' : value;

function TechnicalInfo({ info }) {
  const a = info.audio;
  const fields = {
    'ОС': readable(info.os),
    'Браузер': info.browser === 'unknown' ? 'Не определено' : info.browser + ' ' + info.browserVersion,
    'Connect': info.appVersion,
    'Запуск': info.mode === 'installed' ? 'Приложение' : 'Браузер',
    'Поддержка уведомлений': info.notifications ? 'Да' : 'Нет',
    'Разрешение': permissions[info.permission],
    ...(a && {
      'WebRTC': a.connected ? 'Соединение установлено' : 'Соединение не установлено',
      'Время установки': a.elapsedMs + ' мс',
      'Состояние ICE': a.iceState,
      'Пара ICE': readable(a.localType) + ' / ' + readable(a.remoteType),
    }),
  };
  return <Box sx={{ mt: 3 }}>
    <Typography fontWeight={600}>Техническая информация</Typography>
    {Object.entries(fields).map(([name, value]) => <Box key={name} sx={{
      display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1, mt: 1, fontSize: 14,
    }}><Box component="span" sx={{ color: 'text.secondary' }}>{name}</Box><span>{value}</span></Box>)}
  </Box>;
}

export function FeedbackInbox({ data, filters, onFilters, onChange }) {
  const [selected, setSelected] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  function filter(key, label, choices) {
    return <TextField select fullWidth size="small" label={label} value={filters[key] ?? 'all'}
      disabled={pending} onChange={event => {
        const next = { ...filters, [key]: event.target.value, page: 1 };
        if (next[key] === 'all') delete next[key];
        onFilters(next);
      }}>
      <MenuItem value="all">Все</MenuItem>
      {Object.entries(choices).map(([key, name]) => <MenuItem key={key} value={key}>{name}</MenuItem>)}
    </TextField>;
  }
  async function change(item, status) {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      const response = await apiFetch('/api/admin/feedback/' + item.id, status ? {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }),
      } : { method: 'DELETE' });
      if (response.status === 401 || response.status === 403) { location.reload(); return; }
      if (!response.ok) throw Error();
      const result = await response.json();
      setSelected(status === 'read' ? { ...item, status: result.status } : null);
      onChange(result.newFeedback);
    } catch { setError('Не удалось обновить сообщение. Попробуйте ещё раз.'); }
    finally { setPending(false); setConfirm(false); }
  }
  function open(item) {
    setError('');
    if (item.status === 'new') change(item, 'read');
    else setSelected(item);
  }
  const close = () => { if (!pending) { setSelected(null); setError(''); } };
  const warning = error && <Alert severity="error">{error}</Alert>;
  return <section>
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ maxWidth: 650, mb: 2 }}>
      {filter('category', 'Категория', categories)}
      {filter('status', 'Статус', statuses)}
    </Stack>
    {!selected && warning}
    {!data.items.length && <Typography color="text.secondary">Нет сообщений</Typography>}
    <List disablePadding>
      {data.items.map(item => <ListItemButton divider key={item.id} disabled={pending} onClick={() => open(item)}
        sx={{ display: 'block', p: 1.5 }}>
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
          <Typography variant="body2" color="primary.dark" fontWeight={600}>{categories[item.category]}</Typography>
          <Typography variant="caption" color="text.secondary">{date(item.createdAt)}</Typography>
          <Box component="span" sx={{ ml: 'auto', px: 1, borderRadius: 2, fontSize: 13,
            bgcolor: item.status === 'new' ? '#D8F1F0' : '#f4f5f5' }}>{statuses[item.status]}</Box>
        </Stack>
        <Typography noWrap fontWeight={item.status === 'new' ? 600 : 400} sx={{ mt: 0.75 }}>{item.message}</Typography>
      </ListItemButton>)}
    </List>
    {data.pages > 1 && <Pagination sx={{ mt: 2 }} size="small" count={data.pages} page={data.page}
      onChange={(_, page) => { if (page !== data.page) onFilters({ ...filters, page }); }} />}
    {selected && <Dialog open onClose={close} fullWidth maxWidth="sm" aria-labelledby="message-title"
      slotProps={{ paper: { sx: { m: 1.5, width: 'calc(100% - 24px)' } } }}>
      <DialogTitle id="message-title">{categories[selected.category]}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary">{date(selected.createdAt)} · {statuses[selected.status]}</Typography>
        <Typography sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', mt: 2 }}>{selected.message}</Typography>
        {selected.technical && <TechnicalInfo info={selected.technical} />}
        {warning}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1, px: 2, pb: 2 }}>
        <Button color="error" disabled={pending} onClick={() => setConfirm(true)}>Удалить</Button>
        <Button disabled={pending} onClick={close}>Закрыть</Button>
        {selected.status !== 'processed' && <Button variant="contained" disabled={pending}
          onClick={() => change(selected, 'processed')}>Отметить как обработанное</Button>}
      </DialogActions>
    </Dialog>}
    <Dialog open={confirm} onClose={() => !pending && setConfirm(false)} aria-labelledby="delete-message">
      <DialogTitle id="delete-message">Удалить сообщение?</DialogTitle>
      <DialogContent>Восстановить сообщение будет невозможно.</DialogContent>
      <DialogActions>
        <Button disabled={pending} onClick={() => setConfirm(false)}>Отмена</Button>
        <Button disabled={pending} color="error" onClick={() => change(selected, null)}>Удалить</Button>
      </DialogActions>
    </Dialog>
  </section>;
}
