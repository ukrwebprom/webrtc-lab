import { test, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { io } from 'socket.io-client';

test('test service authenticates, streams to guest and account, and ends independently', async ({ browser, page }) => {
  test.skip(!process.env.CONNECT_BOT_PYTHON, 'Requires the optional bot virtual environment');
  const url = 'http://127.0.0.1:3103';
  const impostor = io(url + '/test-service', { auth: { token: randomBytes(32).toString('hex') }, reconnection: false });
  try {
    const [error] = await once(impostor, 'connect_error');
    expect(error.message).toBe('Unauthorized');
  } finally { impostor.close(); }

  const bot = spawn(process.env.CONNECT_BOT_PYTHON, ['../bot/service.py'], {
    env: { ...process.env, CONNECT_SERVER_URL: url }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  const account = await browser.newContext({ permissions: ['microphone'] });
  try {
    const [output] = await once(bot.stdout, 'data');
    expect(output.toString()).toContain('Service ready');
    await account.addCookies([{ name: 'connect_session', value: '1'.repeat(64), url: 'http://localhost:5174' }]);
    const member = await account.newPage();
    const stats = async () => (await member.request.get('/api/admin/statistics?period=all')).json();
    for (const p of [page, member]) {
      await p.addInitScript(() => {
        const play = HTMLAudioElement.prototype.play;
        window.ringbacks = [];
        HTMLAudioElement.prototype.play = function () {
          if (this.src.endsWith('/sounds/ringback.mp3')) window.ringbacks.push(this);
          return play.call(this);
        };
        const Native = window.RTCPeerConnection;
        window.RTCPeerConnection = class extends Native {
          constructor(...args) { super(...args); window.pc = this; }
        };
      });
      await p.goto('/');
      await expect(p.locator('header[data-connected="true"]')).toBeVisible();
    }
    const before = await stats();
    const call = async p => {
      if (p !== member) await p.getByLabel('Your name').fill('Guest');
      await p.getByLabel('Connect ID to call').fill(p === member ? '00000001' : '0000 0001');
      await p.getByText('Call', { exact: true }).click();
      await expect(p.getByText('Connected', { exact: true })).toBeVisible({ timeout: 12000 });
      await expect(p.locator('.call-panel')).toContainText('Connect Test Service');
      expect(await p.evaluate(() => window.ringbacks.map(a => [a.paused, a.currentTime]))).toEqual([[true, 0]]);
      await p.waitForFunction(async () => [...(await window.pc.getStats()).values()]
        .some(s => s.type === 'inbound-rtp' && s.totalAudioEnergy > 0));
      expect(await p.evaluate(() => window.pc.getTransceivers()[0].currentDirection)).toBe('recvonly');
    };
    const start = Date.now();
    await Promise.all([call(page), call(member)]);
    await member.getByText('Hang up').click();
    await expect(member.locator('.call-panel')).toHaveCount(0);
    await expect(page.locator('.call-panel')).toHaveCount(0, { timeout: 20000 });
    expect(Date.now() - start).toBeGreaterThan(14500);
    const after = await stats();
    expect(after.totals.testAttempts - before.totals.testAttempts).toBe(2);
    expect(after.totals.testConnected - before.totals.testConnected).toBe(2);
    expect(after.totals.attempts).toBe(before.totals.attempts);
    expect(after.totals.connected).toBe(before.totals.connected);
  } finally {
    bot.kill();
    await account.close();
  }
});
