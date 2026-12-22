import { test, expect } from '@playwright/test';

async function join(page) {
  await page.goto('http://localhost:5174');
  await expect(page.locator('header[data-connected="true"]')).toBeVisible();
}
async function userContext(browser, id, second = false) {
  const context = await browser.newContext({ permissions: ['microphone'], viewport: { width: 390, height: 844 } });
  await context.addCookies([{ name: 'connect_session', value: second ? String(id).repeat(63) + 'a' : String(id).repeat(64), url: 'http://localhost:5174', httpOnly: true, sameSite: 'Lax' }]);
  return context;
}

async function addContact(page, id) {
  await page.getByRole('button', { name: 'Main menu' }).click();
  await page.getByRole('menuitem', { name: 'Add contact' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add contact' });
  await dialog.getByLabel('Connect ID').fill(id);
  await dialog.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(dialog.getByText(id, { exact: true })).toBeVisible();
  if (await dialog.getByRole('button', { name: 'Add', exact: true }).isEnabled()) {
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  } else await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).not.toBeVisible();
}

async function callContact(page, name) {
  await page.getByRole('button', { name: `${name}, Online`, exact: true }).dblclick();
  const dialog = page.getByRole('dialog', { name: `Call to ${name}` });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: `Call ${name}` }).click();
}

test('two-way audio, mute, hangup, decline, busy and peer disconnect', async ({ browser }, testInfo) => {
  const contexts = await Promise.all([1, 2, 3].map(id => userContext(browser, id)));
  for (const context of contexts) await context.addInitScript(() => {
    window.testPeers = [];
    const info = console.info;
    console.info = (event, ...args) => {
      if (event === 'webrtc.audio') window.audioReport = args[0];
      info(event, ...args);
    };
    window.testStreams = [];
    window.testRingtones = [];
    window.testRingbacks = [];
    const NativeAudio = window.Audio;
    window.Audio = function (src) {
      const audio = new NativeAudio(src);
      if (src === '/sounds/ringtone.mp3') window.testRingtones.push(audio);
      if (src === '/sounds/ringback.mp3') window.testRingbacks.push(audio);
      return audio;
    };
    const NativePeer = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends NativePeer {
      constructor(config) { super(config); window.testPeers.push(this); }
    };
    const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      if (window.holdMic) await new Promise(resolve => { window.releaseMic = resolve; });
      const stream = await getUserMedia(constraints);
      window.testStreams.push(stream);
      return stream;
    };
  });
  const [alice, bob, charlie] = await Promise.all(contexts.map(context => context.newPage()));
  const errors = [];
  for (const page of [alice, bob, charlie]) page.on('pageerror', (error) => errors.push(error.message));
  try {
    await join(alice, 'Alice');
    await join(bob, 'Bob');
    await join(charlie, 'Charlie');
    await addContact(alice, '10000002');
    await addContact(bob, '10000001');
    await addContact(charlie, '10000002');
    await expect(alice.getByRole('button', { name: 'Call Alice', exact: true })).toHaveCount(0);
    await bob.evaluate(() => fetch('/api/contacts/folders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Incoming folder' }) }));
    await bob.getByRole('button', { name: 'Open folder Incoming folder' }).dblclick();
    await bob.getByRole('button', { name: 'Main menu' }).click();
    await bob.getByRole('menuitem', { name: 'Add contact' }).click();
    await callContact(alice, 'Bob');
    const incoming = bob.getByRole('dialog', { name: 'Incoming call', exact: true });
    await expect(incoming).toBeVisible();
    await expect(incoming).toContainText('Alice');
    await bob.keyboard.press('Escape');
    await bob.mouse.click(4, 4);
    await expect(incoming).toBeVisible();
    await expect.poll(() => incoming.getByRole('button', { name: 'Accept', exact: true }).evaluate((button) => {
      const rect = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    })).toBe(true);
    await bob.screenshot({ path: testInfo.outputPath('incoming-mobile.png'), animations: 'disabled' });
    await expect.poll(() => bob.evaluate(() => window.testRingtones.some((audio) => !audio.paused && audio.currentTime > 0 && audio.loop))).toBe(true);
    expect(await alice.evaluate(() => window.testRingtones.every((audio) => audio.paused))).toBe(true);
    expect(await bob.evaluate(() => window.testRingtones.filter((audio) => !audio.paused).length)).toBe(1);
    const silent = page => page.evaluate(() => window.testRingbacks.every(a => a.paused && a.currentTime === 0));
    await expect.poll(() => alice.evaluate(() => window.testRingbacks.filter(a => a.loop && !a.paused && a.currentTime > 0).length)).toBe(1);
    expect(await silent(bob)).toBe(true);
    await callContact(charlie, 'Bob');
    await expect(charlie.getByText('This user is already on a call.')).toBeVisible();
    expect(await silent(charlie)).toBe(true);
    await bob.evaluate(() => { window.holdMic = true; });
    await bob.getByRole('button', { name: 'Accept', exact: true }).click();
    await bob.waitForFunction(() => !!window.releaseMic);
    await expect.poll(() => silent(alice)).toBe(true);
    expect(await alice.evaluate(() => window.testPeers.length)).toBe(0);
    await bob.evaluate(() => { window.holdMic = false; window.releaseMic(); });
    await expect(incoming).not.toBeVisible();
    await bob.getByRole('dialog', { name: 'Add contact', exact: true }).getByRole('button', { name: 'Cancel' }).click();
    await bob.getByRole('button', { name: /Desktop/ }).click();
    expect(await bob.evaluate(() => window.testRingtones.every((audio) => audio.paused && audio.currentTime === 0))).toBe(true);
    for (const page of [alice, bob]) {
      await expect(page.getByText('Connected', { exact: true })).toBeVisible({ timeout: 20000 });
      await expect.poll(() => page.evaluate(async () => {
        const stats = await window.testPeers.at(-1).getStats();
        return [...stats.values()].some((stat) => stat.type === 'inbound-rtp' && stat.kind === 'audio' && stat.bytesReceived > 0);
      })).toBe(true);
      await expect(page.locator('time')).not.toHaveText('00:00');
      const report = await page.evaluate(() => window.audioReport);
      expect(report.connected).toBe(true);
      expect(report.elapsedMs).toBeGreaterThanOrEqual(0);
      expect(report.iceState).toMatch(/connected|completed/);
      for (const type of [report.localType, report.remoteType]) expect(type).toMatch(/^(host|srflx|prflx|relay)$/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    const stats = async () => (await alice.request.get('http://localhost:5174/api/admin/statistics?period=all')).json();
    const during = await stats();
    expect(during.live.activeCalls).toBe(1);
    expect(during.totals.connected).toBe(1);
    expect(during.totals.accepted).toBe(1);
    await alice.getByRole('button', { name: 'Mute', exact: true }).click();
    expect(await alice.evaluate(() => window.testStreams.at(-1).getAudioTracks()[0].enabled)).toBe(false);
    await alice.getByRole('button', { name: 'Unmute', exact: true }).click();
    expect(await alice.evaluate(() => window.testStreams.at(-1).getAudioTracks()[0].enabled)).toBe(true);
    await alice.getByRole('button', { name: 'Hang up', exact: true }).click();
    for (const page of [alice, bob]) {
      await expect(page.locator('.call-panel')).not.toBeVisible();
      await expect(page.getByText('Disconnected', { exact: true })).not.toBeVisible();
      await expect(page.locator('.MuiSnackbar-root')).toContainText('Call ended.');
      expect(await page.evaluate(() => window.testStreams.every((stream) => stream.getTracks().every((track) => track.readyState === 'ended')))).toBe(true);
      expect(await page.evaluate(() => window.testPeers.every((pc) => pc.connectionState === 'closed'))).toBe(true);
    }
    await expect(alice.locator('.MuiSnackbar-root')).toContainText('Bob');
    expect((await stats()).totals.durationMs).toBeGreaterThan(0);
    expect((await stats()).live.activeCalls).toBe(0);
    await expect(bob.locator('.MuiSnackbar-root')).toContainText('Alice');
    await bob.getByRole('button', { name: 'Close notification' }).click();
    await expect(bob.locator('.MuiSnackbar-root')).not.toBeVisible();
    await expect(alice.locator('.MuiSnackbar-root')).not.toBeVisible({ timeout: 6000 });
    await callContact(alice, 'Bob');
    await bob.getByRole('button', { name: 'Decline', exact: true }).click();
    await expect(incoming).not.toBeVisible();
    await expect(alice.getByText('Call declined.')).toBeVisible();
    expect(await silent(alice)).toBe(true);
    expect(await bob.evaluate(() => window.testRingtones.every((audio) => audio.paused && audio.currentTime === 0))).toBe(true);
    await callContact(alice, 'Bob');
    await expect(bob.getByRole('button', { name: 'Accept', exact: true })).toBeVisible();
    await alice.getByRole('button', { name: 'Hang up', exact: true }).click();
    expect(await silent(alice)).toBe(true);
    await expect(incoming).not.toBeVisible();
    await expect.poll(() => bob.evaluate(() => window.testRingtones.every((audio) => audio.paused && audio.currentTime === 0))).toBe(true);
    await callContact(bob, 'Alice');
    await alice.getByRole('button', { name: 'Accept', exact: true }).click();
    await expect(bob.getByText('Connected', { exact: true })).toBeVisible({ timeout: 20000 });
    await bob.getByRole('button', { name: 'Account menu' }).click();
    await expect(bob.getByRole('menu').getByText('1000 0002')).toBeVisible();
    await bob.getByRole('menuitem', { name: 'My profile' }).click();
    await expect(bob.getByRole('dialog', { name: 'My profile' }).getByText('Bob')).toBeVisible();
    await bob.getByRole('button', { name: 'Close' }).click();
    await bob.getByRole('button', { name: 'Account menu' }).click();
    await bob.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(bob.getByRole('heading', { name: 'Connect' })).toBeVisible();
    await expect(alice.locator('.call-panel')).not.toBeVisible();
    expect(await alice.evaluate(() => window.testStreams.at(-1).getTracks()[0].readyState)).toBe('ended');
    const dashboard = await contexts[0].newPage();
    await dashboard.goto('http://localhost:5174/admin');
    const chart = dashboard.getByRole('slider', { name: 'Call attempts' });
    await expect(chart).toBeVisible();
    await chart.press('ArrowLeft');
    await expect(chart).toHaveAttribute('aria-valuenow', '6');
    await dashboard.screenshot({ path: testInfo.outputPath('statistics.png'), fullPage: true });
    expect(errors).toEqual([]);
  } finally { await Promise.all(contexts.map(context => context.close())); }
});

test('microphone permission denial ends the call for both clients', async ({ browser }) => {
  const contexts = await Promise.all([1, 2].map(id => userContext(browser, id, true)));
  const [alice, bob] = await Promise.all(contexts.map(context => context.newPage()));
  await bob.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('Denied', 'NotAllowedError'); };
  });
  try {
    await join(alice, 'Alice');
    await join(bob, 'Bob');
    await addContact(alice, '10000002');
    await callContact(alice, 'Bob');
    await bob.getByRole('button', { name: 'Accept', exact: true }).click();
    await expect(bob.getByText(/Microphone access denied/)).toBeVisible();
    await expect(alice.locator('.call-panel')).not.toBeVisible();
    await expect(alice.getByRole('button', { name: 'Bob, Online', exact: true })).toBeEnabled();
  } finally { await Promise.all(contexts.map(context => context.close())); }
});
