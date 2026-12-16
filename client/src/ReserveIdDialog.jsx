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
      if (!fields.name.trim() || /[\x00-\x1f]/.test(fields.name)) return setError('Enter a name or nickname.');
      if ([...fields.password].length < 12) return setError('Your password must be at least 12 characters long.');
      if (fields.password !== fields.confirmation) return setError('Passwords do not match.');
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
    <TextField label="Password" type="password" name="password" autoComplete="current-password" required
      slotProps={{ htmlInput: { maxLength: 1024 } }} />
    {error}
    <Button type="submit" variant="contained" disabled={pending}>Sign in</Button>
  </Box>;
}

export function ReservedDialog({ id, onContinue }) {
  const [notice, setNotice] = useState('');
  async function copy() {
    try { await navigator.clipboard.writeText(id); setNotice('Connect ID copied'); }
    catch { setNotice('Could not copy the Connect ID.'); }
  }
  return <Dialog open fullWidth maxWidth="xs" aria-labelledby="reserved-title">
    <DialogTitle id="reserved-title">This ID is yours!</DialogTitle>
    <DialogContent>
      <Typography>Your permanent Connect ID</Typography>
      <Button aria-label="Copy Connect ID" onClick={copy} endIcon={<ContentCopyIcon />}
        sx={{ fontSize: 28, letterSpacing: 2 }}>{id.slice(0, 4)} {id.slice(4)}</Button>
      {notice && <Typography role="status" variant="body2">{notice}</Typography>}
      <Typography sx={{ my: 2 }}>Save your Connect ID. All you need to sign in on any device is this ID and your password.</Typography>
      <Typography color="text.secondary">No phone number. No email. No extra personal details.</Typography>
    </DialogContent>
    <DialogActions><Button variant="contained" onClick={onContinue}>Continue</Button></DialogActions>
  </Dialog>;
}

export function ReserveIdDialog({ formattedId, initialName, onClose, authenticate }) {
  const [visible, setVisible] = useState(false);
  const { pending, submit, error } = useCredentials(authenticate, 'reserve');

  return <Dialog open onClose={pending ? undefined : onClose} fullWidth aria-labelledby="reserve-id"
    slotProps={{ paper: { sx: { m: 1.5, width: 'calc(100% - 24px)', maxWidth: 440 } } }}>
    <DialogTitle id="reserve-id">Claim your Connect ID</DialogTitle>
    <Box component="form" id="reserve-form" onSubmit={submit} sx={{ display: 'contents' }}>
    <input type="hidden" name="connectId" value={formattedId} />
    <DialogContent sx={{ display: 'grid', gap: 2 }}>
      <Typography variant="h5" color="primary.dark" sx={{ letterSpacing: 2 }}>{formattedId}</Typography>
      <Typography color="text.secondary">Keep this ID permanently without a phone number or email address.</Typography>
      <TextField label="Name or nickname" name="name" defaultValue={initialName} autoComplete="off"
        slotProps={{ htmlInput: { maxLength: 60 } }} />
      <TextField label="Password" name="password" type={visible ? 'text' : 'password'} autoComplete="new-password"
        helperText="At least 12 characters" slotProps={{ htmlInput: { maxLength: 1024 }, input: {
          endAdornment: <InputAdornment position="end">
            <IconButton edge="end" aria-label={visible ? 'Hide password' : 'Show password'}
              onClick={() => setVisible(value => !value)}>
              {visible ? <VisibilityOff /> : <Visibility />}
            </IconButton>
          </InputAdornment>,
        } }} />
      <TextField label="Confirm password" name="confirmation" type="password" autoComplete="new-password"
        slotProps={{ htmlInput: { maxLength: 1024 } }} />
      {error}
    </DialogContent>
    <DialogActions sx={{ px: 3, pb: 2, flexWrap: 'wrap', rowGap: 1 }}>
      <Button onClick={onClose} disabled={pending}>Cancel</Button>
      <Button variant="contained" type="submit" disabled={pending}>Claim ID</Button>
    </DialogActions>
    </Box>
  </Dialog>;
}
