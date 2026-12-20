import MenuIcon from '@mui/icons-material/Menu';
import CloseIcon from '@mui/icons-material/Close';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import PersonOutlineIcon from '@mui/icons-material/PersonOutlined';
import SyncIcon from '@mui/icons-material/Sync';
import LogoutIcon from '@mui/icons-material/Logout';
import CallOutlinedIcon from '@mui/icons-material/CallOutlined';
import PersonAddAltIcon from '@mui/icons-material/PersonAddAlt';
import CreateNewFolderOutlinedIcon from '@mui/icons-material/CreateNewFolderOutlined';
import ShareOutlinedIcon from '@mui/icons-material/ShareOutlined';
import PhoneMissedOutlinedIcon from '@mui/icons-material/PhoneMissedOutlined';
import SettingsIcon from '@mui/icons-material/SettingsOutlined';
import FeedbackIcon from '@mui/icons-material/FeedbackOutlined';
import { FeedbackDialog } from './FeedbackDialog.jsx';
import { Onboarding } from './Onboarding.jsx';
import { DirectCall, invitation, share } from './DirectCall.jsx';
import servicePortrait from './test-service.png';
import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { apiFetch } from './network.js';
import AppBar from '@mui/material/AppBar';
import Box from '@mui/material/Box';
import Toolbar from '@mui/material/Toolbar';
import Avatar from '@mui/material/Avatar';
import IconButton from '@mui/material/IconButton';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Divider from '@mui/material/Divider';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import Button from '@mui/material/Button';
import Link from '@mui/material/Link';
import guestCopy from './guest-copy.svg';
import './guest.css';
import { ReserveIdDialog, ReservedDialog, PasswordLogin } from './ReserveIdDialog.jsx';
import SvgIcon from '@mui/material/SvgIcon';
import Snackbar from '@mui/material/Snackbar';
import Badge from '@mui/material/Badge';
import { MissedCalls } from './MissedCalls.jsx';
import { AddContactDialog } from './Contacts.jsx';
import { ContactDesktop, FolderDialog } from './Desktop.jsx';
import { VoiceCall, idleCall, isIncomingCall } from './VoiceCall.js';
import { IncomingCallDialog } from './IncomingCallDialog.jsx';
import { Ringtone } from './Ringtone.js';
import { clearDeviceNotifications } from './push.js';

async function openSession() {
  const response = await apiFetch('/api/auth/session', { method: 'POST' });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

function GuestPanel({ user, notice, dial, authenticate, onShare }) {
  const nameInput = useRef(null);
  const [initialName, setInitialName] = useState(null);
  const formattedId = user.connectId.slice(0, 4) + ' ' + user.connectId.slice(4);
  return <div className="guest-page">
    <div className="guest-intro">
      <h1>Voice calls <span>in your browser</span></h1>
      <p>No registration. <span>No phone number.</span> No app required.</p>
    </div>
    <div className="guest-actions">
      <aside className="guest-test-call">
        <img src={servicePortrait} alt="" width="50" height="50" />
        <div>
          <strong>Want to try Connect?</strong>
          Make a test call to <span>0000 0001</span>
        </div>
      </aside>
      <div className="guest-dial">
        <DirectCall {...dial} nameInput={nameInput} />
        <Button sx={{ mt: 1 }} onClick={onShare}>Send an invitation</Button>
      </div>
      <section className="guest-id" aria-label="Your temporary Connect ID">
        <div>Your temporary Connect ID</div>
        <Button className="guest-copy" color="inherit" aria-label="Copy Connect ID" onClick={async () => {
          try { await navigator.clipboard.writeText(user.connectId); notice('Connect ID copied'); }
          catch { notice('Could not copy the Connect ID.'); }
        }}>{formattedId}<img src={guestCopy} alt="" /></Button>
        <p>Make this Connect ID yours permanently. No phone number or email required.</p>
        <Link className="guest-claim" href="#reserve-id" underline="none" aria-haspopup="dialog" onClick={event => {
          event.preventDefault();
          setInitialName(nameInput.current?.value ?? '');
        }}>Claim your Connect ID</Link>
      </section>
    </div>
    <footer>made by <strong>Hot Nachos</strong></footer>
    {initialName !== null && <ReserveIdDialog formattedId={formattedId} initialName={initialName} authenticate={authenticate}
      onClose={() => setInitialName(null)} />}
  </div>;
}

export default function App() {
  const socketRef = useRef(null);
  const voiceRef = useRef(null);
  const audioRef = useRef(null);
  const [call, setCall] = useState(idleCall);
  const [missed, setMissed] = useState({ revision: -1, calls: [] });
  const [missedOpen, setMissedOpen] = useState(false);
  function updateMissed(value) { setMissed((old) => value.revision >= old.revision ? value : old); }
  const [callNotice, setCallNotice] = useState(null);
  const noticeId = useRef(0);
  const [elapsed, setElapsed] = useState(0);
  const [user, setUser] = useState(undefined);
  const [accountActions, setAccountActions] = useState({});
  const [switching, setSwitching] = useState(false);
  const [settings, setSettings] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [pushNotice, setPushNotice] = useState('');
  const [{ clientId, publicBaseUrl }, setConfig] = useState({});
  const sendInvitation = () => share(user, publicBaseUrl, setPushNotice);
  const [signup, setSignup] = useState(false);
  const authenticating = useRef(false);
  const [reserved, setReserved] = useState(false);
  async function authenticate(action, fields) {
    if (authenticating.current) return;
    authenticating.current = true;
    try {
      const response = await apiFetch('/api/auth/' + action, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fields),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.user) return data?.error || 'Could not complete the request.';
      // Retire the guest socket before its delayed disconnect can reload the success dialog.
      socketRef.current?.disconnect();
      try { localStorage.setItem('connect:account-changed', crypto.randomUUID()); } catch {}
      if (action === 'login') {
        window.location.reload();
        return;
      }
      setReserved(true);
      setAccountActions(data);
      setUser(data.user);
    } catch { return 'Could not reach the server.'; }
    finally { authenticating.current = false; }
  }
  const [googleButton, setGoogleButton] = useState(null);
  const [loginError, setLoginError] = useState('');
  const [online, setOnline] = useState(false);
  const [desktop, setDesktop] = useState({ contacts: [], folders: [], revision: null });
  const { contacts, folders, revision } = desktop;
  function setContacts(value) { setDesktop((previous) => ({ ...previous, contacts: typeof value === 'function' ? value(previous.contacts) : value })); }
  function onSnapshot(value) {
    if (!value || !Array.isArray(value.contacts) || !Array.isArray(value.folders) || !Number.isSafeInteger(value.revision)) return;
    setDesktop((previous) => previous.revision !== null && value.revision < previous.revision ? previous : value);
  }
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [addContactOpen, setAddContactOpen] = useState(false);
  const [error, setError] = useState('');
  const [menuAnchor, setMenuAnchor] = useState(null);
  const personal = menuAnchor?.id === 'profile-trigger';
  const commands = Boolean(menuAnchor && !personal);
  const [connectionNotice, setConnectionNotice] = useState('');
  const numberInput = useRef(null);
  const closeMenu = () => setMenuAnchor(null);
  const run = action => () => { closeMenu(); action(); };
  const [profileOpen, setProfileOpen] = useState(false);

  const guest = user?.type === 'guest';
  const [dialOpen, setDialOpen] = useState(false);
  useEffect(() => {
    if (!user || invitation || !new URLSearchParams(location.search).has('dial')) return;
    history.replaceState(null, '', '/');
    if (guest) numberInput.current?.focus();
    else setDialOpen(true);
  }, [user, guest]);
  const guestDial = useRef(null);
  const opening = useRef(null);
  useEffect(() => {
    opening.current ??= navigator.locks ? navigator.locks.request('connect-session', openSession) : openSession();
    Promise.all([opening.current, apiFetch('/api/auth/config').then(r => r.json())])
      .then(([session, config]) => { setUser(session.user); setAccountActions(session); setConfig(config); })
      .catch(err => { setUser(null); setError(err.message || 'Could not reach the server.'); });
  }, []);

  useEffect(() => {
    if (!googleButton || !guest || !clientId) return;
    let cancelled = false;
    const init = () => {
      if (cancelled || !window.google?.accounts?.id) return;
      window.google.accounts.id.initialize({ client_id: clientId, callback: async ({ credential }) => {
        try {
          const response = await apiFetch('/api/auth/google', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credential }) });
          if (!response.ok) throw new Error();
          try { localStorage.setItem('connect:account-changed', crypto.randomUUID()); } catch {}
          window.location.reload();
        } catch { setLoginError('Could not sign in with Google.'); }
      } });
      window.google.accounts.id.renderButton(googleButton, { theme: 'outline', size: 'large', text: 'signin_with', locale: 'en' });
    };
    if (window.google?.accounts?.id) init();
    else { const script = document.createElement('script'); script.src = 'https://accounts.google.com/gsi/client?hl=en'; script.async = true; script.onload = init; script.onerror = () => { if (!cancelled) setLoginError('Could not load Google Sign-In.'); }; document.head.appendChild(script); }
    return () => { cancelled = true; };
  }, [googleButton, guest, clientId]);

  useEffect(() => {
    if (!guest) return;
    let last = Date.now();
    const renew = async () => {
      if (Date.now() - last < 60000) return;
      last = Date.now();
      try {
        const session = await openSession();
        if (session.user.id !== user.id || session.user.type !== 'guest') window.location.reload();
      } catch { last = 0; }
    };
    window.addEventListener('pointerdown', renew);
    window.addEventListener('keydown', renew);
    const timer = call.busy && setInterval(renew, 60000);
    return () => {
      clearInterval(timer);
      window.removeEventListener('pointerdown', renew);
      window.removeEventListener('keydown', renew);
    };
  }, [guest, user, call.busy]);

  useEffect(() => {
    if (!user) return;
    const socket = io({ autoConnect: false, withCredentials: true, auth: cb => cb({ visible: !document.hidden }) });
    socketRef.current = socket;
    const voice = new VoiceCall(socket, audioRef.current, (next) => {
      setCall(next);
      if (next.busy) setCallNotice(null);
      else if (next.peer && next.message) setCallNotice({ id: ++noticeId.current, text: `${next.peer.name}: ${next.message}` });
    }, new Ringtone());
    voiceRef.current = voice;
    let reconnecting = false;
    const reconcile = (callId) => navigator.serviceWorker?.controller?.postMessage({ type: 'reconcile', callId });
    const visibility = () => {
      if (socket.connected) socket.emit('call:visibility', !document.hidden, Boolean(voice.current?.accepted));
      if (!document.hidden) reconcile();
    };
    document.addEventListener('visibilitychange', visibility);
    socket.on('call:dismiss', ({ callId }) => reconcile(callId));
    function retry() {
      if (!reconnecting) setConnectionNotice('Connection lost. Reconnecting…');
      reconnecting = true;
    }
    socket.on('connect', () => {
      reconcile();
      if (reconnecting) setConnectionNotice('Connection restored');
      reconnecting = false;
      setOnline(true);
      setError('');
    });
    socket.on('contacts:update', setContacts);
    socket.on('desktop:update', onSnapshot);
    socket.on('missed:update', updateMissed);
    socket.on('disconnect', (reason) => {
      if (guest && reason === 'io server disconnect' && !authenticating.current) window.location.reload();
      setOnline(false);
      if (socket.active) retry();
    });
    socket.on('connect_error', (err) => {
      setOnline(false);
      if (socket.active) {
        retry();
      } else {
        setError(err.message);
      }
    });
    socket.connect();
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      voice.onChange = () => {};
      voice.dispose();
      voiceRef.current = null;
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [user]);

  useEffect(() => {
    if (!call.startedAt) {
      setElapsed(0);
      return;
    }
    const tick = () => setElapsed(Math.floor((Date.now() - call.startedAt) / 1000));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [call.startedAt]);

  useEffect(() => {
    const changed = (event) => { if (event.key === 'connect:account-changed') window.location.reload(); };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, []);

  async function switchAccount() {
    if (switching) return;
    setSwitching(true);
    try {
      const path = accountActions.canReturnToMyAccount ? 'return-to-account' : 'switch-test-user';
      const response = await apiFetch(`/api/auth/${path}`, { method: 'POST' });
      if (!response.ok) throw new Error((await response.json()).error || 'Could not switch accounts.');
      await clearDeviceNotifications();
      // Cookies are shared by tabs in this browser, but never by other devices.
      // No identity or tokens are stored in localStorage: only a reload signal.
      try { localStorage.setItem('connect:account-changed', crypto.randomUUID()); } catch { /* Storage may be disabled. */ }
      window.location.reload();
    } catch (error) { setError(error.message); setSwitching(false); setMenuAnchor(null); }
  }

  async function logout() {
    try {
      const response = await apiFetch('/api/auth/logout', { method: 'POST' });
      if (!response.ok) throw new Error();
      await clearDeviceNotifications();
      try { localStorage.setItem('connect:account-changed', crypto.randomUUID()); } catch {}
      window.location.reload();
    } catch { setError('Could not sign out.'); }
  }

  const dial = { numberInput, user, disabled: !online || call.busy, guestDial,
    start(peer) { setDialOpen(false); voiceRef.current?.start(peer); } };
  if (user === undefined) return <main>Loading…</main>;
  if (!user) return <main><p role="alert">{error}</p><Button onClick={() => window.location.reload()}>Try again</Button></main>;

  return (
    <>
      <AppBar data-connected={online} position="static" elevation={0}
        sx={{ bgcolor: '#fff', color: '#202124', borderBottom: '1px solid #e2e4e7' }}>
        <Toolbar variant="dense" sx={{ minHeight: 48, justifyContent: 'space-between', gap: { xs: 1, sm: 2 }, px: { xs: 1, sm: 3 } }}>
          <Box component="h1" sx={{ m: 0, minWidth: 0, flexShrink: 1, lineHeight: 0 }}>
            <Box component="img" src="/connect.svg" alt="Connect"
              sx={{ display: 'block', width: { xs: 100, sm: 122 }, maxWidth: '100%', height: 'auto' }} />
          </Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
            {guest ? <Button variant="contained" disableElevation sx={{ whiteSpace: 'nowrap', textTransform: 'none' }}
              onClick={() => { setLoginError(''); setSignup(true); }}>Sign In</Button> :
              <IconButton id="profile-trigger" aria-label="Account menu" aria-haspopup="menu" aria-expanded={personal}
                onClick={event => setMenuAnchor(event.currentTarget)} sx={{ width: 44, height: 44 }}>
                <Avatar variant="rounded" src={user.avatarUrl || undefined} alt={user.name}
                  slotProps={{ img: { referrerPolicy: 'no-referrer' } }}
                  sx={{ width: 36, height: 36, borderRadius: 2, bgcolor: personal ? 'primary.main' : 'primary.light', color: 'primary.dark' }}>
                  <PersonOutlineIcon fontSize="small" />
                </Avatar>
              </IconButton>}
            <IconButton id="commands-trigger" aria-label="Main menu" aria-expanded={commands} aria-haspopup="menu"
              onClick={event => setMenuAnchor(event.currentTarget)} sx={{ width: 44, height: 44, color: 'inherit' }}>
              <Badge color="error" variant="dot" invisible={!missed.calls.length}>
                {commands ? <CloseIcon /> : <MenuIcon />}
              </Badge>
            </IconButton>
            <Menu anchorEl={menuAnchor} open={Boolean(menuAnchor)} onClose={closeMenu}
              anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}
              slotProps={{ paper: { elevation: 0, sx: { width: 260, mt: 1, border: '1px solid #e2e4e7', borderRadius: 3,
                '& .MuiMenuItem-root': { gap: 1.5, minHeight: 44, fontSize: 14 },
                '& .MuiSvgIcon-root': { fontSize: 19 }, '& .MuiDivider-root': { mx: 1.5 } } } }}>
              {personal && <MenuItem aria-label="Copy Connect ID" onClick={run(async () => {
                try { await navigator.clipboard.writeText(user.connectId); setPushNotice('Connect ID copied'); }
                catch { setPushNotice('Could not copy the Connect ID.'); }
              })}>
                <Box sx={{ flex: 1, color: '#60646c' }}>My Connect ID
                  <Box sx={{ color: 'primary.dark', fontSize: 19, fontWeight: 600, mt: 1 }}>{user.connectId.slice(0, 4)} {user.connectId.slice(4)}</Box>
                </Box><ContentCopyIcon />
              </MenuItem>}
              {personal && <Divider />}
              {personal && <MenuItem onClick={run(() => setProfileOpen(true))}><PersonOutlineIcon />My Profile</MenuItem>}
              {personal && (accountActions.canSwitchToTestUser || accountActions.canReturnToMyAccount) &&
                <MenuItem disabled={switching} onClick={run(switchAccount)}><SyncIcon />{accountActions.canReturnToMyAccount ? 'Return to My Account' : 'Switch to Test User'}</MenuItem>}
              {personal && <Divider />}
              {personal && <MenuItem disabled={switching} onClick={run(logout)}><LogoutIcon />Sign out</MenuItem>}
              {commands && <MenuItem disabled={call.busy} onClick={run(() => {
                if (invitation) window.location.assign('/?dial=1');
                else if (guest) requestAnimationFrame(() => numberInput.current?.focus());
                else setDialOpen(true);
              })}><CallOutlinedIcon />Call by ID</MenuItem>}
              {commands && !guest && <MenuItem disabled={!online} onClick={run(() => setAddContactOpen(true))}><PersonAddAltIcon />Add contact</MenuItem>}
              {commands && !guest && <MenuItem disabled={!online || revision === null} onClick={run(() => setCreateFolderOpen(true))}><CreateNewFolderOutlinedIcon />Create folder</MenuItem>}
              {commands && <MenuItem onClick={run(sendInvitation)}><ShareOutlinedIcon />Send an invitation</MenuItem>}
              {commands && <Divider />}
              {commands && <MenuItem onClick={run(() => setMissedOpen(true))}>
                <PhoneMissedOutlinedIcon />Missed calls
                <Badge badgeContent={missed.calls.length} color="error" sx={{ ml: 'auto', mr: 1 }} />
              </MenuItem>}
              {commands && !guest && <MenuItem disabled={switching} onClick={run(() => setSettings(true))}><SettingsIcon />Settings</MenuItem>}
              {commands && <MenuItem onClick={run(() => setFeedbackOpen(true))}><FeedbackIcon />Feedback</MenuItem>}
            </Menu>
          </Box>
        </Toolbar>
      </AppBar>
      {feedbackOpen && <FeedbackDialog onClose={() => setFeedbackOpen(false)} notice={setPushNotice} />}
      {reserved && <ReservedDialog id={user.connectId} onContinue={() => setReserved(false)} />}
      {!guest && !reserved && <Onboarding key={'setup-' + user.id} user={user} busy={call.busy} settings={settings} onClose={() => setSettings(false)} />}
      {guest && <Dialog open={signup} onClose={() => setSignup(false)} fullWidth maxWidth="xs" aria-labelledby="signup-title">
        <DialogTitle id="signup-title">Sign In</DialogTitle>
        <DialogContent>
          <PasswordLogin authenticate={authenticate} />
          <Divider sx={{ my: 2, color: 'text.secondary' }}>or</Divider>
          {clientId && <Box component="p" sx={{ mt: 0, mb: 2, textAlign: 'center' }}>You can also sign in with Google.</Box>}
          <Box ref={setGoogleButton} sx={{ display: 'flex', justifyContent: 'center' }} />
          {!clientId && <p>Google sign-in is currently unavailable.</p>}
          {loginError && <p className="error" role="alert">{loginError}</p>}
        </DialogContent>
        <DialogActions><Button onClick={() => setSignup(false)}>Close</Button></DialogActions>
      </Dialog>}
      {createFolderOpen && <FolderDialog revision={revision} onClose={() => setCreateFolderOpen(false)} onSnapshot={onSnapshot} />}
      {addContactOpen && <AddContactDialog onClose={() => setAddContactOpen(false)} contacts={contacts} />}
      <Dialog open={profileOpen} onClose={() => setProfileOpen(false)} aria-labelledby="profile-title" fullWidth maxWidth="xs">
        <DialogTitle id="profile-title">My profile</DialogTitle>
        <DialogContent>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, pt: 1 }}>
            <Avatar src={user.avatarUrl || undefined} alt={user.name} slotProps={{ img: { referrerPolicy: 'no-referrer' } }} sx={{ width: 48, height: 48 }}>{user.name?.charAt(0)}</Avatar>
            <Box><strong>{user.name}</strong><Box sx={{ color: '#60646c', fontSize: 14 }}>Connect ID: {user.connectId.slice(0, 4)} {user.connectId.slice(4)}</Box></Box>
          </Box>
        </DialogContent>
        <DialogActions><Button onClick={() => setProfileOpen(false)}>Close</Button></DialogActions>
      </Dialog>
      <main className="desktop">
        {error && <p className="error" role="alert">{error}</p>}
        <audio ref={audioRef} autoPlay playsInline />
        <Dialog open={dialOpen} onClose={() => setDialOpen(false)} maxWidth="xs" fullWidth>
          <DialogTitle>Call by ID</DialogTitle>
          <DialogContent><Box sx={{ pt: 1 }}><DirectCall {...dial} /></Box></DialogContent>
        </Dialog>
        {invitation ? <Box sx={{ mx: 'auto', width: 'min(340px, 90%)', pt: '8vh' }}>
          <DirectCall {...dial} />
        </Box> : guest ? <GuestPanel dial={dial} user={user} notice={setPushNotice} authenticate={authenticate} onShare={sendInvitation} /> : <ContactDesktop contacts={contacts} folders={folders} missedCalls={missed.calls} revision={revision} onSnapshot={onSnapshot} online={online} callBusy={call.busy}
          onCall={(peer) => voiceRef.current?.start(peer)} onError={setError}
          onAddContact={() => setAddContactOpen(true)} onCreateFolder={() => setCreateFolderOpen(true)} />}
        {call.peer && call.busy && !isIncomingCall(call) && (
          <section className="call-panel" aria-labelledby="call-heading">
            <h2 id="call-heading">{call.incoming ? 'Incoming call' : 'Call'}: {call.peer.name}</h2>
            <p role="status">{call.status}</p>
            {call.startedAt && <p>Duration: <time>{String(Math.floor(elapsed / 60)).padStart(2, '0')}:{String(elapsed % 60).padStart(2, '0')}</time></p>}
            {call.message && <p role="status">{call.message}</p>}
            {call.busy && (
              <div className="actions">
                {call.incoming ? (
                  <>
                    <button type="button" onClick={() => voiceRef.current.accept()}>Accept</button>
                    <button type="button" className="secondary" onClick={() => voiceRef.current.decline()}>Decline</button>
                  </>
                ) : (
                  <>
                    <button type="button" className="secondary" disabled={!call.startedAt}
                      aria-pressed={call.muted} onClick={() => voiceRef.current.mute()}>{call.muted ? 'Unmute' : 'Mute'}</button>
                    <button type="button" onClick={() => voiceRef.current.finish()}>Hang up</button>
                  </>
                )}
              </div>
            )}
            {call.playbackBlocked && <button type="button" onClick={() => voiceRef.current.play()}>Enable audio</button>}
          </section>
        )}
      </main>
      {missedOpen && <MissedCalls onClose={() => setMissedOpen(false)} onUpdate={updateMissed} online={online} callBusy={call.busy}
        onCall={(peer) => guest ? guestDial.current?.(peer) : voiceRef.current?.start(peer)} />}
      {isIncomingCall(call) && <IncomingCallDialog peer={call.peer}
        onAccept={() => voiceRef.current?.accept()} onDecline={() => voiceRef.current?.decline()} />}
      <Snackbar key={callNotice?.id} open={Boolean(callNotice)} autoHideDuration={4000}
        disableWindowBlurListener anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        message={callNotice?.text}
        onClose={(_, reason) => { if (reason !== 'clickaway') setCallNotice(null); }}
        action={<IconButton size="small" color="inherit" aria-label="Close notification" onClick={() => setCallNotice(null)}>
          <SvgIcon fontSize="small"><path d="m18.3 5.71-1.41-1.42L12 9.17 7.11 4.29 5.7 5.71 10.59 10.6 5.7 15.49l1.41 1.42L12 12.02l4.89 4.89 1.41-1.42-4.89-4.89z" /></SvgIcon>
        </IconButton>} />
      <Snackbar key={connectionNotice} open={Boolean(connectionNotice)} message={connectionNotice}
        autoHideDuration={4000} onClose={() => setConnectionNotice('')} />
      <Snackbar open={Boolean(pushNotice)} autoHideDuration={6000} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        message={pushNotice} onClose={(_, reason) => { if (reason !== 'clickaway') setPushNotice(''); }}
        action={<IconButton size="small" color="inherit" aria-label="Close notification status" onClick={() => setPushNotice('')}>×</IconButton>} />
    </>
  );
}
