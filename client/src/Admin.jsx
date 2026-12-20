import { useEffect, useState } from 'react';
import { Alert, Box, LinearProgress, Link, Paper, Tab, Tabs, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { FeedbackInbox } from './FeedbackInbox.jsx';
import { apiFetch } from './network.js';
import './admin.css';

const periods = { today: 'Today', yesterday: 'Yesterday', week: '7 days', month: '30 days', all: 'All time' };
const outcomes = { connected: 'Connected', missed: 'Missed', declined: 'Declined',
  cancelled: 'Canceled', failed: 'Connection errors' };
const number = n => n.toLocaleString('en-US', { maximumFractionDigits: 1 });
const ratio = (n, total) => total ? n * 100 / total : 0;
const percent = n => number(n) + '%';
const dayFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
const date = iso => dayFormat.format(Date.parse(iso));
function duration(ms) {
  const seconds = Math.round(ms / 1000);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(n => String(n).padStart(2, '0')).join(':');
}

function Cards({ title, values }) {
  return <section>
    <h2>{title}</h2>
    <div className="admin-cards">
      {Object.entries(values).map(([name, value]) =>
        <Paper variant="outlined" key={name}>
          <span>{name}</span><strong>{typeof value === 'number' ? number(value) : value}</strong>
        </Paper>)}
    </div>
  </section>;
}

function Daily({ days, title, metric }) {
  const [hover, setHover] = useState(null);
  const rate = metric === 'rate';
  const values = days.map(d => rate ? ratio(d.connected, d.accepted) : d[metric]);
  const format = rate ? percent : number;
  const max = rate ? 100 : Math.max(1, ...values);
  const selected = hover == null ? days.length - 1 : Math.min(hover, days.length - 1);
  const readout = rate && !days[selected].accepted ? 'No accepted calls' : format(values[selected]);
  const total = days.some(d => rate ? d.accepted : d[metric]);
  return <Paper variant="outlined">
    <h3>{title}</h3>
    {!total ? <div className="admin-empty">No data</div> : <>
      <div className="admin-readout">{date(days[selected].day)} · <b>{readout}</b></div>
      <div className="admin-plot" role="slider" aria-label={title} tabIndex={0}
        aria-valuemin={1} aria-valuemax={days.length} aria-valuenow={selected + 1}
        aria-valuetext={date(days[selected].day) + ': ' + readout}
        onKeyDown={e => {
          if (e.key === 'ArrowLeft') setHover(Math.max(0, selected - 1));
          if (e.key === 'ArrowRight') setHover(Math.min(days.length - 1, selected + 1));
        }}
        onPointerLeave={e => { if (e.pointerType === 'mouse') setHover(null); }}>
        <div className="admin-scale"><span>{format(max)}</span><span>0</span></div>
        {values.map((v, i) => <div key={days[i].day} className="admin-column"
          onPointerEnter={() => setHover(i)} onPointerDown={() => setHover(i)}>
          <div style={{ height: (v / max * 100) + '%', background: i === selected ? '#11676B' : '#79CDD0' }} />
        </div>)}
      </div>
      <div className="admin-dates"><span>{date(days[0].day)}</span>
        {days.length > 1 && <span>{date(days.at(-1).day)}</span>}</div>
    </>}
  </Paper>;
}

function Results({ totals }) {
  return <Paper variant="outlined">
    <h3>Call outcomes</h3>
    {Object.entries(outcomes).map(([key, label]) =>
      <div key={key} className="admin-result">
        <span>{label}</span>
        <LinearProgress variant="determinate" value={ratio(totals[key], totals.attempts)} />
        <b>{number(totals[key])}</b>
      </div>)}
  </Paper>;
}

function Dashboard({ data }) {
  const { live, totals: t, days } = data;
  return <>
    <Cards title="Right now" values={{
      'Registered accounts': live.accounts, 'Google accounts': live.google, 'Password accounts': live.password,
      'Active in the last 24 hours': live.active24, 'Registered users online': live.registered, 'Guests online': live.guests,
      'Active calls': live.activeCalls, 'Notification subscriptions': live.subscriptions,
    }} />
    <Cards title="Registrations during this period" values={{
      'New accounts': t.accounts, 'New guest sessions': t.guests, 'Guests who claimed an ID': t.reserved,
      'Guest conversion rate': percent(ratio(t.reserved, t.guests)),
    }} />
    <Cards title="Calls during this period" values={{
      'Call attempts': t.attempts, 'Accepted calls': t.accepted, 'Successful connections': t.connected,
      'Connection success rate': percent(ratio(t.connected, t.accepted)),
      'Missed': t.missed, 'Declined': t.declined, 'Canceled': t.cancelled,
      'Connection errors': t.failed,
      'Average call duration': duration(t.durationMs / (t.completed || 1)),
      'Total call duration': duration(t.durationMs),
      'Average connection time': number(t.setupMs / (t.connected || 1) / 1000) + ' s',
    }} />
    <Cards title="Connect Test Service" values={{
      'Test call attempts': t.testAttempts, 'Test connections': t.testConnected,
    }} />
    <section>
      <h2>Daily trends</h2>
      <div className="admin-charts">
        <Daily days={days} metric="accounts" title="New accounts" />
        <Daily days={days} metric="guests" title="New guest sessions" />
        <Daily days={days} metric="active" title="Active registered users" />
        <Daily days={days} metric="attempts" title="Call attempts" />
        <Results totals={t} />
        <Daily days={days} metric="rate" title="Connection success rate for accepted calls" />
      </div>
    </section>
    <Typography component="footer" variant="body2" color="text.secondary">
      Data since {new Date(data.started).toLocaleString('en-US', { timeZone: 'Europe/Kyiv' })}. Dates are in Kyiv time.
      Guest conversion is the percentage of guests who started a session during this period and claimed their ID with a password.
      Calls are counted on the day they start. Duration is added when the call ends.
    </Typography>
  </>;
}

export default function Admin() {
  const [period, setPeriod] = useState('week');
  const [section, setSection] = useState('statistics');
  const [filters, setFilters] = useState({ page: 1 });
  const [revision, refreshList] = useState(0);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const path = section === 'statistics' ? 'statistics?period=' + period : 'feedback?' + new URLSearchParams(filters);
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function refresh() {
      try {
        const response = await apiFetch('/api/admin/' + path,
          { signal: controller.signal, cache: 'no-store' });
        if (response.status === 401 || response.status === 403) {
          setData(null);
          setError('Only the project owner can access this page.');
          return;
        }
        if (!response.ok) throw Error();
        const result = await response.json();
        if (controller.signal.aborted) return;
        setData(result);
        setError('');
      } catch {
        if (controller.signal.aborted) return;
        setData(null);
        setError('Could not refresh the data.');
      }
      timer = setTimeout(refresh, 30000);
    }
    refresh();
    const changed = event => {
      if (event.key === 'connect:account-changed') location.reload();
    };
    window.addEventListener('storage', changed);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener('storage', changed);
    };
  }, [path, revision]);
  return <Box className="connect-admin">
    <header><img src="/connect.svg" alt="Connect" />
      {data && <span>Updated at {new Date(data.now).toLocaleTimeString('en-US')}</span>}
    </header>
    {error ? <Alert severity="warning">{error} <Link href="/">Open Connect</Link></Alert> :
      !data ? <LinearProgress /> : <>
        <div className="admin-controls">
          <Tabs value={section} aria-label="Sections" onChange={(_, next) => { setData(null); setSection(next); }}
            sx={{ '& .MuiTab-root': { textTransform: 'none', px: 1, minWidth: 0, fontSize: 15 },
              '& .MuiTab-root.Mui-selected': { color: 'primary.dark' } }}>
            <Tab value="statistics" label="Statistics" />
            <Tab value="feedback" label={<Box component="span">Feedback
              <Box component="span" sx={{ ml: 0.75, px: 0.75, py: 0.25, borderRadius: 3, fontSize: 13,
                color: 'primary.dark', bgcolor: '#D8F1F0' }}>{data.newFeedback}</Box>
            </Box>} />
          </Tabs>
          {section === 'statistics' && <ToggleButtonGroup size="small" exclusive value={period} aria-label="Period"
            onChange={(_, next) => { if (next) { setData(null); setPeriod(next); } }}>
            {Object.entries(periods).map(([value, label]) =>
              <ToggleButton key={value} value={value}>{label}</ToggleButton>)}
          </ToggleButtonGroup>}
        </div>
        {section === 'statistics' ? <Dashboard key={period} data={data} /> :
          <FeedbackInbox data={data} filters={filters}
            onFilters={next => { setData(null); setFilters(next); }}
            onChange={newFeedback => {
              setData(old => old && { ...old, newFeedback });
              refreshList(value => value + 1);
            }} />}
      </>}
  </Box>;
}
