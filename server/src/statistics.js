export const adminEmail = 'ukrwebprom@gmail.com';
const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Kyiv' });
const day = time => calendar.format(time);
const shift = (date, days) => new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
const periods = { today: 1, yesterday: 1, week: 7, month: 30, all: 0 };
const metrics = ['accounts', 'guests', 'reserved', 'active', 'attempts', 'accepted', 'connected',
  'missed', 'declined', 'cancelled', 'failed', 'completed', 'durationMs', 'setupMs',
  'testAttempts', 'testConnected'];

export function createStatistics(db, users, clock = Date.now) {
  // Only this connection runs these triggers. There is no history of individual registrations.
  db.function('stats_day', value => day(typeof value === 'string' ? Date.parse(value) : value ?? clock()));
  db.exec(`
    CREATE TABLE IF NOT EXISTS stats_config (id INTEGER PRIMARY KEY CHECK(id=1), started TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS stats_daily (day TEXT PRIMARY KEY,
      ${metrics.map(key => key + ' INTEGER NOT NULL DEFAULT 0').join(', ')});
    CREATE TABLE IF NOT EXISTS stats_recent (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, seen INTEGER NOT NULL);
    CREATE TEMP TRIGGER stats_user_insert AFTER INSERT ON main.users
    WHEN NEW.google_id IS NOT 'local:connect-test-user' BEGIN
      INSERT INTO stats_daily(day, guests, accounts)
      VALUES (stats_day(NULL), COALESCE(NEW.google_id,'') GLOB 'guest:*', COALESCE(NEW.google_id,'') NOT GLOB 'guest:*')
      ON CONFLICT(day) DO UPDATE SET guests=guests+excluded.guests, accounts=accounts+excluded.accounts;
    END;
    CREATE TEMP TRIGGER stats_promotion AFTER UPDATE OF google_id ON main.users
    WHEN OLD.google_id GLOB 'guest:*' AND COALESCE(NEW.google_id,'') NOT GLOB 'guest:*' BEGIN
      INSERT INTO stats_daily(day, accounts) VALUES (stats_day(NULL),1)
      ON CONFLICT(day) DO UPDATE SET accounts=accounts+1;
      UPDATE stats_daily SET reserved=reserved+1 WHERE NEW.google_id IS NULL
        AND OLD.created_at >= (SELECT started FROM stats_config)
        AND day=stats_day(OLD.created_at);
    END;`);
  const columns = db.prepare('PRAGMA table_info(stats_daily)').all();
  for (const key of ['testAttempts', 'testConnected']) {
    if (!columns.some(column => column.name === key)) {
      db.exec(`ALTER TABLE stats_daily ADD COLUMN ${key} INTEGER NOT NULL DEFAULT 0`);
    }
  }
  db.prepare('INSERT OR IGNORE INTO stats_config VALUES (1, ?)').run(new Date(clock()).toISOString());
  const started = db.prepare('SELECT started FROM stats_config').get().started;
  const increment = new Map();
  function add(date, changes) {
    const keys = Object.keys(changes);
    const columns = keys.join(',');
    if (!increment.has(columns)) {
      increment.set(columns, db.prepare(`INSERT INTO stats_daily(day,${columns})
        VALUES (?,${keys.map(() => '?')}) ON CONFLICT(day) DO UPDATE SET
        ${keys.map(k => k + '=' + k + '+excluded.' + k)}`));
    }
    increment.get(columns).run(date, ...Object.values(changes));
  }

  const last = db.prepare('SELECT seen FROM stats_recent WHERE user_id=?');
  const touch = db.prepare('INSERT INTO stats_recent VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET seen=excluded.seen');
  const purge = db.prepare('DELETE FROM stats_recent WHERE seen <= ? AND stats_day(seen) <> ?');
  const testId = db.prepare("SELECT id FROM users WHERE google_id='local:connect-test-user'").get()?.id;
  function online() {
    const guests = new Set(), registered = new Set();
    for (const { userId, type } of users.values()) {
      if (userId !== testId) (type === 'guest' ? guests : registered).add(userId);
    }
    return { guests, registered };
  }
  function activity(ids) {
    const now = Math.floor(clock() / 60000) * 60000, today = day(now);
    db.exec('SAVEPOINT activity');
    try {
      // Keep today's marker on the 25-hour daylight saving transition day.
      if (!ids) purge.run(now - 86400000, today);
      let count = 0;
      for (const id of ids ?? online().registered) {
        if (id === testId) continue;
        const previous = last.get(id)?.seen;
        if (!previous || day(previous) !== today) count++;
        else if (now - previous < 60000) continue;
        touch.run(id, now);
      }
      if (count) add(today, { active: count });
      db.exec('RELEASE activity');
    } catch (error) {
      db.exec('ROLLBACK TO activity; RELEASE activity');
      throw error;
    }
  }
  let activeCalls = 0;
  function callEvent(event, call, reason) {
    const date = day(call.createdAt);
    const now = clock();
    if (call.test) {
      if (event === 'start') add(date, { testAttempts: 1 });
      if (event === 'connected' && call.connectedAt == null) {
        call.connectedAt = now;
        add(date, { testConnected: 1 });
      }
      return;
    }
    if (event === 'start') add(date, { attempts: 1 });
    if (event === 'missed') add(date, { attempts: 1, missed: 1 });
    if (event === 'accept') {
      call.acceptedAt = now;
      add(date, { accepted: 1 });
    }
    if (event === 'connected' && call.connectedAt == null && call.acceptedAt != null) {
      call.connectedAt = now;
      activeCalls++;
      add(date, { connected: 1, setupMs: Math.max(0, now - call.acceptedAt) });
    }
    if (event === 'end') {
      if (call.connectedAt != null) {
        activeCalls--;
        add(date, { completed: 1, durationMs: Math.max(0, now - call.connectedAt) });
      } else if (reason === 'declined') add(date, { declined: 1 });
      else if (reason === 'cancelled') add(date, { cancelled: 1 });
      else if (call.acceptedAt != null) add(date, { failed: 1 });
      else add(date, { missed: 1 });
    }
  }
  function snapshot(period) {
    if (!Object.hasOwn(periods, period)) return null;
    const now = clock();
    const end = shift(day(now), period === 'yesterday' ? -1 : 0);
    const start = periods[period] ? shift(end, 1 - periods[period]) : day(Date.parse(started));
    const rows = db.prepare('SELECT * FROM stats_daily WHERE day BETWEEN ? AND ?').all(start, end);
    const index = new Map(rows.map(row => [row.day, row]));
    const totals = Object.fromEntries(metrics.map(k => [k, 0]));
    const days = [];
    for (let date = start; date <= end; date = shift(date, 1)) {
      const row = { day: date };
      for (const key of metrics) {
        row[key] = index.get(date)?.[key] ?? 0;
        totals[key] += row[key];
      }
      days.push(row);
    }
    const counts = db.prepare(`SELECT count(*) AS accounts, count(google_id) AS google,
      count(*)-count(google_id) AS password FROM users
      WHERE google_id IS NULL OR (google_id NOT GLOB 'guest:*' AND google_id != 'local:connect-test-user')`).get();
    const subscriptions = db.prepare(`SELECT count(*) AS n FROM push_subscriptions p JOIN sessions s
      ON p.session_hash=s.token_hash AND p.user_id=s.user_id WHERE s.expires_at > ?`).get(now).n;
    const active24 = db.prepare('SELECT count(*) AS n FROM stats_recent WHERE seen > ?').get(now - 86400000).n;
    const current = online();
    return { started, now, days, totals, live: { ...counts, active24, subscriptions, activeCalls,
      guests: current.guests.size, registered: current.registered.size } };
  }
  // Do not interrupt signalling if an analytics write fails.
  const safe = fn => (...args) => {
    try { fn(...args); } catch { console.warn('statistics.write_failed'); }
  };
  return { snapshot, activity: safe(activity), call: safe(callEvent) };
}
