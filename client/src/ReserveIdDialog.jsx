import { useState } from 'react';
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton,
  InputAdornment, TextField, Typography } from '@mui/material';
import Visibility from '@mui/icons-material/Visibility';
import VisibilityOff from '@mui/icons-material/VisibilityOff';

import ContentCopyIcon from '@mui/icons-material/ContentCopy';

function useCredentials(authenticate, action) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    if (pending) return;
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    if (action === 'reserve') {
      if (!fields.name.trim() || /[\x00-\x1f]/.test(fields.name)) return setError('Введите имя или псевдоним.');
      if ([...fields.password].length < 12) return setError('Минимальная длина пароля — 12 символов.');
      if (fields.password !== fields.confirmation) return setError('Пароли не совпадают.');
    }
    setError('');
    setPending(true);
    setError(await authenticate(action, fields));
    setPending(false);
  }
  return { pending, submit, error: error && <Typography role="alert" color="error">{error}</Typography> };
}

export function PasswordLogin({ authenticate }) {
  const { pending, submit, error } = useCredentials(authenticate, 'login');
  return <Box component="form" onSubmit={submit} sx={{ display: 'grid', gap: 2, pt: 1 }}>
    <TextField label="Connect ID" name="connectId" autoComplete="username" required
      slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 24 } }} />
    <TextField label="Пароль" type="password" name="password" autoComplete="current-password" required
      slotProps={{ htmlInput: { maxLength: 1024 } }} />
    {error}
    <Button type="submit" variant="contained" disabled={pending}>Войти</Button>
  </Box>;
}

export function ReservedDialog({ id, onContinue }) {
  const [notice, setNotice] = useState('');
  async function copy() {
    try { await navigator.clipboard.writeText(id); setNotice('Connect ID скопирован'); }
    catch { setNotice('Не удалось скопировать Connect ID.'); }
  }
  return <Dialog open fullWidth maxWidth="xs" aria-labelledby="reserved-title">
    <DialogTitle id="reserved-title">Теперь этот ID ваш!</DialogTitle>
    <DialogContent>
      <Typography>Ваш постоянный Connect ID</Typography>
      <Button aria-label="Скопировать Connect ID" onClick={copy} endIcon={<ContentCopyIcon />}
        sx={{ fontSize: 28, letterSpacing: 2 }}>{id.slice(0, 4)} {id.slice(4)}</Button>
      {notice && <Typography role="status" variant="body2">{notice}</Typography>}
      <Typography sx={{ my: 2 }}>Сохраните свой Connect ID. Для входа с любого устройства вам понадобятся только этот ID и ваш пароль</Typography>
      <Typography color="text.secondary">Без номера телефона. Без электронной почты. Без лишних данных</Typography>
    </DialogContent>
    <DialogActions><Button variant="contained" onClick={onContinue}>Продолжить</Button></DialogActions>
  </Dialog>;
}

export function ReserveIdDialog({ formattedId, initialName, onClose, authenticate }) {
  const [visible, setVisible] = useState(false);
  const { pending, submit, error } = useCredentials(authenticate, 'reserve');

  return <Dialog open onClose={pending ? undefined : onClose} fullWidth aria-labelledby="reserve-id"
    slotProps={{ paper: { sx: { m: 1.5, width: 'calc(100% - 24px)', maxWidth: 440 } } }}>
    <DialogTitle id="reserve-id">Закрепить Connect ID</DialogTitle>
    <Box component="form" id="reserve-form" onSubmit={submit} sx={{ display: 'contents' }}>
    <input type="hidden" name="connectId" value={formattedId} />
    <DialogContent sx={{ display: 'grid', gap: 2 }}>
      <Typography variant="h5" color="primary.dark" sx={{ letterSpacing: 2 }}>{formattedId}</Typography>
      <Typography color="text.secondary">Сохраните этот ID за собой. Вам не понадобится номер телефона или электронная почта</Typography>
      <TextField label="Имя или псевдоним" name="name" defaultValue={initialName} autoComplete="off"
        slotProps={{ htmlInput: { maxLength: 60 } }} />
      <TextField label="Пароль" name="password" type={visible ? 'text' : 'password'} autoComplete="new-password"
        helperText="Не менее 12 символов" slotProps={{ htmlInput: { maxLength: 1024 }, input: {
          endAdornment: <InputAdornment position="end">
            <IconButton edge="end" aria-label={visible ? 'Скрыть пароль' : 'Показать пароль'}
              onClick={() => setVisible(value => !value)}>
              {visible ? <VisibilityOff /> : <Visibility />}
            </IconButton>
          </InputAdornment>,
        } }} />
      <TextField label="Повторите пароль" name="confirmation" type="password" autoComplete="new-password"
        slotProps={{ htmlInput: { maxLength: 1024 } }} />
      {error}
    </DialogContent>
    <DialogActions sx={{ px: 3, pb: 2, flexWrap: 'wrap', rowGap: 1 }}>
      <Button onClick={onClose} disabled={pending}>Отмена</Button>
      <Button variant="contained" type="submit" disabled={pending}>Закрепить ID</Button>
    </DialogActions>
    </Box>
  </Dialog>;
}
