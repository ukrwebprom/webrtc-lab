import { useState } from 'react';
import { Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel,
  IconButton, MenuItem, TextField, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import { version } from '../package.json';
import { apiFetch } from './network.js';
import { audioDiagnostics } from './VoiceCall.js';
import { supportsNotifications } from './push.js';
import { categories } from './feedback.js';

function technicalInfo() {
  const ua = navigator.userAgent;
  const os = /iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'iPadOS'
    : /iPhone|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'ChromeOS'
    : /Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'unknown';
  const browsers = [
    ['Edge', /Edg(?:A|iOS)?\/(\d+(?:\.\d+)?)/], ['Opera', /OPR\/(\d+(?:\.\d+)?)/],
    ['Samsung Internet', /SamsungBrowser\/(\d+(?:\.\d+)?)/],
    ['Firefox', /(?:Firefox|FxiOS)\/(\d+(?:\.\d+)?)/], ['Chrome', /(?:Chrome|CriOS)\/(\d+(?:\.\d+)?)/],
    ['Safari', /Version\/(\d+(?:\.\d+)?).*Safari/],
  ];
  const [browser, pattern] = browsers.find(([, re]) => re.test(ua)) ?? ['unknown'];
  const installed = navigator.standalone || matchMedia('(display-mode: standalone), (display-mode: window-controls-overlay)').matches;
  return {
    os, browser, browserVersion: pattern?.exec(ua)[1] ?? 'unknown', appVersion: version,
    mode: installed ? 'installed' : 'browser', notifications: supportsNotifications(),
    permission: window.Notification?.permission ?? 'unavailable', audio: audioDiagnostics(),
  };
}

export function FeedbackDialog({ onClose, notice }) {
  const [category, setCategory] = useState('problem');
  const [text, setText] = useState('');
  const [include, setInclude] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const length = [...text].length;
  const disabled = pending || !text.trim() || length > 3000;
  async function send(event) {
    event.preventDefault();
    if (disabled) return;
    setPending(true);
    setError('');
    try {
      const body = { category, message: text.trim() };
      if (include) {
        body.includeTechnical = true;
        body.technical = technicalInfo();
      }
      const response = await apiFetch('/api/feedback', {
        method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        setError(data?.error || 'Не удалось отправить сообщение. Попробуйте ещё раз.');
        return;
      }
      onClose();
      notice('Спасибо! Ваше сообщение поможет нам сделать Connect лучше');
    } catch {
      setError('Не удалось отправить сообщение. Проверьте подключение и попробуйте ещё раз.');
    } finally { setPending(false); }
  }
  return <Dialog open fullWidth aria-labelledby="feedback-title" onClose={pending ? undefined : onClose}
    slotProps={{ paper: { component: 'form', onSubmit: send, sx: { m: 1.5, width: 'calc(100% - 24px)', maxWidth: 440 } } }}>
    <DialogTitle id="feedback-title" sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
      Обратная связь
      <IconButton aria-label="Закрыть" edge="end" disabled={pending} onClick={onClose}><CloseIcon /></IconButton>
    </DialogTitle>
    <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <Typography color="text.secondary">Расскажите нам о своём опыте использования Connect. Ваше мнение поможет сделать его лучше</Typography>
      <TextField select label="Категория сообщения" value={category} disabled={pending}
        onChange={event => setCategory(event.target.value)}>
        {Object.entries(categories).map(([key, label]) => <MenuItem key={key} value={key}>{label}</MenuItem>)}
      </TextField>
      <TextField multiline minRows={4} maxRows={8} label="Ваше сообщение" value={text} disabled={pending}
        onChange={event => setText(event.target.value)} error={length > 3000} helperText={length + ' / 3000'} />
      <FormControlLabel disabled={pending} label="Приложить техническую информацию"
        control={<Checkbox checked={include} onChange={event => setInclude(event.target.checked)} />} />
      <Typography variant="body2" color="text.secondary">Вы можете отправить сообщение анонимно</Typography>
      {error && <Typography role="alert" color="error">{error}</Typography>}
    </DialogContent>
    <DialogActions sx={{ px: 3, pb: 2 }}>
      <Button fullWidth variant="contained" type="submit" disabled={disabled}>Отправить</Button>
    </DialogActions>
  </Dialog>;
}
