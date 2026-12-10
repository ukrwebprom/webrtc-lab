import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import AppBar from '@mui/material/AppBar';
import Box from '@mui/material/Box';
import Toolbar from '@mui/material/Toolbar';
import Typography from '@mui/material/Typography';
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
import { VoiceCall, idleCall } from './VoiceCall.js';

export default function App() {
  const socketRef = useRef(null);
  const voiceRef = useRef(null);
  const audioRef = useRef(null);
  const [call, setCall] = useState(idleCall);
  const [elapsed, setElapsed] = useState(0);
  const [user, setUser] = useState(undefined);
  const [clientId, setClientId] = useState('');
  const googleButton = useRef(null);
  const [active, setActive] = useState(false);
  const [online, setOnline] = useState(false);
  const [users, setUsers] = useState([]);
  const [error, setError] = useState('');
  const [menuAnchor, setMenuAnchor] = useState(null);
  const [profileOpen, setProfileOpen] = useState(false);

  useEffect(() => {
    Promise.all([fetch('/api/auth/session').then(r => r.json()), fetch('/api/auth/config').then(r => r.json())])
      .then(([session, config]) => { setUser(session.user); setClientId(config.clientId); })
      .catch(() => { setUser(null); setError('Не удалось связаться с сервером.'); });
  }, []);

  useEffect(() => {
    if (user !== null || !clientId) return;
    let cancelled = false;
    const init = () => {
      if (cancelled || !window.google?.accounts?.id || !googleButton.current) return;
      window.google.accounts.id.initialize({ client_id: clientId, callback: async ({ credential }) => {
        try {
          const response = await fetch('/api/auth/google', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credential }) });
          if (!response.ok) throw new Error();
          setUser((await response.json()).user); setError('');
        } catch { setError('Не удалось войти через Google.'); }
      } });
      window.google.accounts.id.renderButton(googleButton.current, { theme: 'outline', size: 'large', text: 'signin_with' });
    };
    if (window.google?.accounts?.id) init();
    else { const script = document.createElement('script'); script.src = 'https://accounts.google.com/gsi/client'; script.async = true; script.onload = init; script.onerror = () => setError('Не удалось загрузить Google Sign-In.'); document.head.appendChild(script); }
    return () => { cancelled = true; };
  }, [user, clientId]);

  useEffect(() => {
    if (!user) return;
    const socket = io({ autoConnect: false });
    socketRef.current = socket;
    setActive(true);
    socket.connect();
    const voice = new VoiceCall(socket, audioRef.current, setCall);
    voiceRef.current = voice;
    socket.on('connect', () => {
      setOnline(true);
      setError('');
    });
    socket.on('users:update', (list) => {
      setUsers(list.filter((user) => user.id !== socket.id));
    });
    socket.on('disconnect', () => {
      setOnline(false);
      setUsers([]);
      if (!socket.active) setActive(false);
    });
    socket.on('connect_error', (err) => {
      setOnline(false);
      setUsers([]);
      if (socket.active) {
        setError('Сервер недоступен. Повторяем подключение…');
      } else {
        setActive(false);
        setError(err.message);
      }
    });
    return () => {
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

  async function logout() {
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST' });
      if (!response.ok) throw new Error();
      setMenuAnchor(null); setUser(null); setActive(false); setOnline(false); setUsers([]); setCall(idleCall); setError('');
    } catch { setError('Не удалось выйти из аккаунта.'); }
  }

  if (user === undefined) return <main>Загрузка…</main>;
  if (!user) return <main className="login"><h1>Connect</h1><div ref={googleButton} />{!clientId && <p>Google Client ID не настроен.</p>}{error && <p role="alert">{error}</p>}</main>;

  return (
    <>
      <AppBar position="static" elevation={0}
        sx={{ bgcolor: '#fff', color: '#202124', borderBottom: '1px solid #e2e4e7' }}>
        <Toolbar variant="dense" sx={{ minHeight: 48, justifyContent: 'space-between', gap: 2 }}>
          <Typography component="h1" sx={{ fontSize: 18, fontWeight: 600, fontFamily: 'inherit' }}>
            Connect
          </Typography>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
            <Box role="status" sx={{ display: 'flex', alignItems: 'center', gap: 1, fontSize: 14,
              color: online ? '#237344' : '#60646c' }}>
              <Box component="span" aria-hidden="true"
                sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: online ? '#237344' : '#777' }} />
              {online ? 'Online' : 'Offline'}
            </Box>
            <IconButton aria-label="Account menu" aria-controls={menuAnchor ? 'account-menu' : undefined}
              aria-haspopup="menu" aria-expanded={Boolean(menuAnchor)} onClick={(event) => setMenuAnchor(event.currentTarget)}
              sx={{ padding: '3px', minHeight: 0, border: 0, background: 'transparent', '&:hover': { background: '#f1f3f4' } }}>
              <Avatar src={user.avatarUrl || undefined} alt={user.name} slotProps={{ img: { referrerPolicy: 'no-referrer' } }}
                sx={{ width: 36, height: 36, fontSize: 16 }}>{user.name?.charAt(0)}</Avatar>
            </IconButton>
            <Menu id="account-menu" anchorEl={menuAnchor} open={Boolean(menuAnchor)} onClose={() => setMenuAnchor(null)}
              anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}
              slotProps={{ paper: { sx: { minWidth: 220, mt: 1 } } }}>
              <Box sx={{ px: 2, py: 1, color: '#60646c', fontSize: 14 }}>
                Connect ID<br /><Box component="span" sx={{ color: '#202124', fontWeight: 600, fontSize: 16 }}>{user.connectId.slice(0, 4)} {user.connectId.slice(4)}</Box>
              </Box>
              <Divider />
              <MenuItem onClick={() => { setMenuAnchor(null); setProfileOpen(true); }}>My profile</MenuItem>
              <MenuItem onClick={logout}>Sign out</MenuItem>
            </Menu>
          </Box>
        </Toolbar>
      </AppBar>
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
      <main>
        <p className="connection-message" role="status">{online ? 'Вы подключены.' : active ? 'Подключаемся к серверу…' : 'Соединение закрыто.'}</p>
        {error && <p className="error" role="alert">{error}</p>}
        <audio ref={audioRef} autoPlay playsInline />
        {call.peer && (
          <section aria-labelledby="call-heading">
            <h2 id="call-heading">{call.incoming ? 'Входящий звонок' : 'Звонок'}: {call.peer.name}</h2>
            <p role="status">{call.status}</p>
            {call.startedAt && <p>Длительность: <time>{String(Math.floor(elapsed / 60)).padStart(2, '0')}:{String(elapsed % 60).padStart(2, '0')}</time></p>}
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
            {call.playbackBlocked && <button type="button" onClick={() => voiceRef.current.play()}>Включить звук</button>}
          </section>
        )}
        <section aria-labelledby="users-heading">
          <h2 id="users-heading">Подключённые пользователи <span className="count">({users.length})</span></h2>
          {!online ? <p>Список появится после подключения.</p> : users.length === 0 ? (
            <p>Пока нет других подключённых пользователей.</p>
          ) : (
            <ul>{users.map((user) => (
              <li key={user.id} className="user-row">
                <span>{user.name}</span>
                <button type="button" className="secondary" disabled={call.busy || !online}
                  aria-label={`Call ${user.name}`} onClick={() => voiceRef.current.start(user)}>Call</button>
              </li>
            ))}</ul>
          )}
        </section>
      </main>
    </>
  );
}
