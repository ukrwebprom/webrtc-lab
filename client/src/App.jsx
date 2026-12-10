import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import AppBar from '@mui/material/AppBar';
import Box from '@mui/material/Box';
import Toolbar from '@mui/material/Toolbar';
import Typography from '@mui/material/Typography';
import { VoiceCall, idleCall } from './VoiceCall.js';

export default function App() {
  const socketRef = useRef(null);
  const voiceRef = useRef(null);
  const audioRef = useRef(null);
  const [call, setCall] = useState(idleCall);
  const [elapsed, setElapsed] = useState(0);
  const [name, setName] = useState('');
  const [active, setActive] = useState(false);
  const [online, setOnline] = useState(false);
  const [users, setUsers] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    const socket = io({ autoConnect: false });
    socketRef.current = socket;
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
  }, []);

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

  function connect(event) {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName || trimmedName.length > 40) {
      setError('Введите имя длиной от 1 до 40 символов.');
      return;
    }
    setName(trimmedName);
    setError('');
    setActive(true);
    socketRef.current.auth = { name: trimmedName };
    socketRef.current.connect();
  }

  function disconnect() {
    voiceRef.current.finish('Вы отключились от сервера.', false);
    socketRef.current.disconnect();
    setActive(false);
    setOnline(false);
    setUsers([]);
    setError('');
  }

  return (
    <>
      <AppBar position="static" elevation={0}
        sx={{ bgcolor: '#fff', color: '#202124', borderBottom: '1px solid #e2e4e7' }}>
        <Toolbar variant="dense" sx={{ minHeight: 48, justifyContent: 'space-between', gap: 2 }}>
          <Typography component="h1" sx={{ fontSize: 18, fontWeight: 600, fontFamily: 'inherit' }}>
            Connect
          </Typography>
          <Box role="status" sx={{ display: 'flex', alignItems: 'center', gap: 1, fontSize: 14,
            color: online ? '#237344' : '#60646c' }}>
            <Box component="span" aria-hidden="true"
              sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: online ? '#237344' : '#777' }} />
            {online ? 'Online' : 'Offline'}
          </Box>
        </Toolbar>
      </AppBar>
      <main>
        <form onSubmit={connect}>
          <label htmlFor="username">Имя пользователя</label>
          <input id="username" value={name} onChange={(event) => setName(event.target.value)}
            placeholder="Введите имя" autoComplete="nickname" maxLength={40}
            required disabled={active} />
          <div className="actions">
            <button type="submit" disabled={active || !name.trim()}>Connect</button>
            <button type="button" className="secondary" onClick={disconnect} disabled={!active}>Disconnect</button>
          </div>
        </form>
        <p className="connection-message" role="status">
          {online ? `Вы подключены как ${name}.` : active ? 'Подключаемся к серверу…' : 'Введите имя и нажмите Connect.'}
        </p>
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
