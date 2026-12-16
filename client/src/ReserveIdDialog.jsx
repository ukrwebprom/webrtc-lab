import { useState } from 'react';
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton,
  InputAdornment, TextField, Typography } from '@mui/material';
import Visibility from '@mui/icons-material/Visibility';
import VisibilityOff from '@mui/icons-material/VisibilityOff';

export function ReserveIdDialog({ formattedId, initialName, onClose }) {
  const [visible, setVisible] = useState(false);

  return <Dialog open onClose={onClose} fullWidth aria-labelledby="reserve-id"
    slotProps={{ paper: { sx: { m: 1.5, width: 'calc(100% - 24px)', maxWidth: 440 } } }}>
    <DialogTitle id="reserve-id">Закрепить Connect ID</DialogTitle>
    <DialogContent sx={{ display: 'grid', gap: 2 }}>
      <Typography variant="h5" color="primary.dark" sx={{ letterSpacing: 2 }}>{formattedId}</Typography>
      <Typography color="text.secondary">Сохраните этот ID за собой. Вам не понадобится номер телефона или электронная почта</Typography>
      <TextField label="Имя или псевдоним" defaultValue={initialName} autoComplete="off" />
      <TextField label="Пароль" type={visible ? 'text' : 'password'} autoComplete="new-password"
        slotProps={{ input: {
          endAdornment: <InputAdornment position="end">
            <IconButton edge="end" aria-label={visible ? 'Скрыть пароль' : 'Показать пароль'}
              onClick={() => setVisible(value => !value)}>
              {visible ? <VisibilityOff /> : <Visibility />}
            </IconButton>
          </InputAdornment>,
        } }} />
      <TextField label="Повторите пароль" type="password" autoComplete="new-password" />
    </DialogContent>
    <DialogActions sx={{ px: 3, pb: 2, flexWrap: 'wrap', rowGap: 1 }}>
      <Button onClick={onClose}>Отмена</Button>
      <Button variant="contained" disabled>Закрепить ID</Button>
    </DialogActions>
  </Dialog>;
}
