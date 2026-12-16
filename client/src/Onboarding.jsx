import { useEffect, useState } from 'react';
import { Box, Button, Dialog, DialogContent, Switch } from '@mui/material';
import DevicesIcon from '@mui/icons-material/Devices';
import BellIcon from '@mui/icons-material/NotificationsNone';
import CheckIcon from '@mui/icons-material/CheckCircleOutlined';
import { disableNotifications, enableNotifications, notificationsEnabled, pushRequest, supportsNotifications } from './push.js';

const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = matchMedia('(display-mode: standalone), (display-mode: window-controls-overlay)');
const installedMode = () => standalone.matches || navigator.standalone === true;
let installPrompt;
let installationConfirmed = false;
// Capture the one-shot event even before the session has loaded.
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPrompt = event;
});
window.addEventListener('appinstalled', () => {
  installationConfirmed = true;
  installPrompt = null;
});

function instructions() {
  const ua = navigator.userAgent;
  if (/Android/.test(ua)) return 'Open the browser menu and select “Install app” or “Add to Home screen”.';
  if (/Edg\//.test(ua)) return 'In the Edge menu, open “Apps” and select “Install this site as an app”.';
  if (/Firefox\//.test(ua)) return 'If you don’t see an install button in the Firefox address bar, open Connect in Chrome or Edge.';
  if (/Chrome|Chromium/.test(ua)) return 'In the browser menu, open “Cast, save, and share” and select “Install page as app”.';
  if (/Safari/.test(ua)) return 'In Safari, choose File → Add to Dock.';
  return 'Look for the install option in your browser menu or open Connect in Chrome or Edge.';
}

function Success({ children }) {
  return <Box role="status" sx={{ color: '#237344', display: 'flex', alignItems: 'center', gap: 1 }}>
    <CheckIcon fontSize="small" />{children}
  </Box>;
}

function Section({ icon, title, children, control }) {
  return <Box sx={{ mt: 2.5 }}>
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, mb: 1 }}>
      <Box sx={{ display: 'grid', placeItems: 'center', bgcolor: '#D8F1F0', color: 'primary.dark', p: 1, borderRadius: 2 }}>{icon}</Box>
      <Box component="strong" sx={{ flex: 1 }}>{title}</Box>
      {control}
    </Box>
    {children}
  </Box>;
}

export function Onboarding({ user, settings, onClose, busy }) {
  const [installed, setInstalled] = useState(() => installedMode() || installationConfirmed);
  const needsHome = ios && !installed;
  const key = 'connect:setup:' + user.connectId + (needsHome ? ':ios-browser' : '');
  const [welcome, setWelcome] = useState(() => {
    try { return !localStorage.getItem(key); } catch { return false; }
  });
  const [manual, setManual] = useState(false);
  const [pending, setPending] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [config, setConfig] = useState(null);
  const [error, setError] = useState('');
  const [permission, setPermission] = useState(window.Notification?.permission);
  const [checking, setChecking] = useState(true);
  const supported = supportsNotifications();
  const requested = settings || welcome;
  const open = requested && !busy && !(ios && installed && welcome && checking);

  useEffect(() => {
    const update = () => setInstalled(installationConfirmed || installedMode());
    standalone.addEventListener('change', update);
    window.addEventListener('appinstalled', update);
    return () => {
      standalone.removeEventListener('change', update);
      window.removeEventListener('appinstalled', update);
    };
  }, []);

  useEffect(() => {
    if (!requested || pending) return;
    let active = true;
    async function refresh() {
      setPermission(window.Notification?.permission);
      try {
        if (needsHome || !supported) return;
        const [state, options] = await Promise.all([notificationsEnabled(), pushRequest('/config')]);
        if (!active) return;
        setConfig(options);
        setEnabled(state);
        if (ios && installed && state && welcome && checking) {
          setWelcome(false);
          try { localStorage.setItem(key, '1'); } catch {}
        }
      } catch {
        if (active) setError('Could not check notification settings. Reopen Settings to try again.');
      } finally { if (active) setChecking(false); }
    }
    if (settings) setChecking(true);
    refresh();
    window.addEventListener('focus', refresh);
    return () => { active = false; window.removeEventListener('focus', refresh); };
  }, [requested, settings, needsHome, installed, supported, key, welcome, pending]);

  useEffect(() => {
    if (open && welcome) {
      try { localStorage.setItem(key, '1'); } catch {}
    }
  }, [open, welcome, key]);

  function close() {
    setWelcome(false);
    setManual(false);
    setError('');
    onClose();
  }
  async function install() {
    const prompt = installPrompt;
    if (!prompt) return setManual(true);
    installPrompt = null;
    try {
      await prompt.prompt();
      await prompt.userChoice;
    } catch { setManual(true); }
  }
  async function toggle() {
    setPending(true);
    setError('');
    try {
      if (enabled) await disableNotifications();
      else await enableNotifications(config, user.id);
      setEnabled(!enabled);
    } catch {
      if (window.Notification?.permission !== 'denied') setError('Could not update notification settings. Please try again.');
    } finally {
      setPermission(window.Notification?.permission);
      setPending(false);
    }
  }
  const hint = needsHome ? 'Available after you install the app'
    : !supported ? 'This browser does not support notifications. Try another browser.'
    : permission === 'denied' ? (ios ? 'In your device settings, go to Notifications → Connect and allow notifications.'
      : 'Notifications are blocked. In your browser’s site settings, go to Notifications and select Allow.')
    : !checking && !config?.enabled && !error ? 'Notifications are temporarily unavailable.' : '';
  const disabled = pending || checking || Boolean(hint) || !config?.enabled;
  return <Dialog open={open} onClose={close} aria-labelledby="setup-title"
    slotProps={{ paper: { sx: { width: 'calc(100% - 24px)', maxWidth: 440, m: 1.5, maxHeight: 'calc(100dvh - 24px)', bgcolor: '#fff', borderRadius: 3 } } }}>
    <DialogContent sx={{ p: { xs: 2, sm: 3 }, '& p': { fontSize: 14, mt: 0, mb: 1.25 },
      '& .MuiButton-root': { textTransform: 'none' } }}>
      {welcome && <Box sx={{ textAlign: 'center' }}>
        <img src="/connect.svg" width="122" alt="Connect" />
      </Box>}
      <Box component="h2" id="setup-title" sx={{ textAlign: 'center', my: 1, fontSize: 22 }}>
        {welcome ? 'You’re all set!' : 'Settings'}
      </Box>
      {welcome && <Box component="p" sx={{ textAlign: 'center' }}>Set up Connect to stay in touch</Box>}
      <Section title={welcome ? 'Install Connect' : 'App installation'} icon={<DevicesIcon />}>
        {welcome && <p>Open Connect with one tap from your home screen.</p>}
        {installed ? <Success>App installed</Success> : needsHome ? <>
          <Box component="ol" sx={{ pl: 2.5, my: 1, fontSize: 14 }}>
            <li>Tap Share.</li><li>Select Add to Home Screen.</li><li>Open Connect from your home screen.</li>
          </Box>
          <p>If you don’t see this option, open Connect in Safari.</p>
        </> : <>
          <Button variant="outlined" fullWidth onClick={install}>Install app</Button>
          {manual && <Box role="status" sx={{ mt: 1, fontSize: 14 }}>{instructions()}</Box>}
        </>}
      </Section>
      <Section title={welcome ? 'Enable notifications' : 'Notifications'} icon={<BellIcon />}
        control={!welcome && <Switch checked={enabled} disabled={disabled} onChange={toggle}
          slotProps={{ input: { 'aria-label': 'Notifications' } }} />}>
        {welcome && <p>Get notified about incoming calls even when Connect is closed.</p>}
        {enabled ? <Success>Notifications enabled</Success> : welcome &&
          <Button fullWidth variant="outlined" disabled={disabled} onClick={toggle}>Allow notifications</Button>}
        {hint && <Box sx={{ mt: 1, fontSize: 14, color: 'text.secondary' }}>{hint}</Box>}
        {error && <Box role="alert" sx={{ mt: 1, fontSize: 14, color: 'error.main' }}>{error}</Box>}
      </Section>
      <Button fullWidth variant="contained" disableElevation sx={{ mt: 3 }} onClick={close}>{welcome ? 'Continue' : 'Close'}</Button>
    </DialogContent>
  </Dialog>;
}
