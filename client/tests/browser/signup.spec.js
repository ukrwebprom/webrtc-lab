import { test, expect } from '@playwright/test';

for (const width of [320, 390, 1440]) {
  test('guest sign in and call form at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 900 });
    await page.route('**/api/auth/config', route => route.fulfill({ json: { clientId: 'test' } }));
    await page.addInitScript(() => {
      window.google = { accounts: { id: { initialize() {}, renderButton(node) {
        const button = document.createElement('button');
        button.textContent = 'Sign in with Google';
        node.append(button);
      } } } };
    });
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('header[data-connected="true"]')).toBeVisible();
    const signup = page.getByRole('button', { name: 'Sign In' });
    await expect(signup).toBeInViewport({ ratio: 1 });
    const invitation = page.getByText('Send an invitation');
    await expect(invitation).toBeInViewport();
    // The test-call portrait above the form extends the page on short phones.
    if (width === 320) await invitation.evaluate(el => el.scrollIntoView({ block: 'center' }));
    await expect(invitation).toBeInViewport({ ratio: 1 });
    await expect(page.getByText('Call', { exact: true })).toHaveCSS('background-color', 'rgb(216, 241, 240)');
    await expect(signup).toHaveCSS('color', 'rgb(23, 45, 54)');
    await expect(page.getByText('Send an invitation')).toHaveCSS('color', 'rgb(17, 103, 107)');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    const name = page.getByLabel('Your name');
    await name.fill('Alex');
    await expect(page.locator('label.Mui-focused')).toHaveCSS('color', 'rgb(17, 103, 107)');
    const reserve = page.getByRole('link', { name: 'Claim your Connect ID' });
    const id = await page.getByLabel('Copy Connect ID').textContent();
    await reserve.focus();
    await page.keyboard.press('Enter');
    const setup = page.getByRole('dialog', { name: 'Claim your Connect ID' });
    await expect(setup.getByText(id.trim(), { exact: true })).toBeVisible();
    await expect(setup.getByLabel('Name or nickname')).toHaveValue('Alex');
    const password = setup.getByLabel('Password', { exact: true });
    await password.fill('example');
    await setup.getByLabel('Show password').click();
    await expect(password).toHaveAttribute('type', 'text');
    await setup.getByLabel('Hide password').click();
    await expect(password).toHaveAttribute('type', 'password');
    await setup.getByLabel('Confirm password').fill('example');
    await setup.getByText('Claim ID').click();
    await expect(setup.getByRole('alert')).toContainText('12 characters');
    expect(await setup.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await setup.getByText('Cancel').click();
    await reserve.click();
    await expect(password).toHaveValue('');
    await expect(setup.getByLabel('Confirm password')).toHaveValue('');
    await page.keyboard.press('Escape');
    await expect(setup).toHaveCount(0);
    for (const key of ['Escape', 'Close']) {
      await signup.click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('button', { name: 'Sign in with Google' })).toBeInViewport();
      await expect(dialog).toHaveAccessibleName('Sign In');
      await expect(dialog.getByText('or', { exact: true })).toBeVisible();
      await expect(dialog.getByText('You can also sign in with Google.', { exact: true })).toBeVisible();
      await expect(dialog.getByText(/permanent Connect ID/)).toHaveCount(0);
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      if (key === 'Escape') await page.keyboard.press(key);
      else await dialog.getByText(key).click();
      await expect(dialog).toHaveCount(0);
      await expect(name).toHaveValue('Alex');
    }
  });
}

test('reserve the current ID, onboarding, second device, sign out and sign in', async ({ page, browser }) => {
  const password = 'example-1234';
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/');
  const id = (await page.getByLabel('Copy Connect ID').textContent()).trim();
  await page.getByLabel('Your name').fill('Alex');
  await page.getByRole('link', { name: 'Claim your Connect ID' }).click();
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill('another-password');
  await page.getByText('Claim ID').click();
  await expect(page.getByRole('alert')).toContainText('do not match');
  await page.getByLabel('Confirm password').fill(password);
  await page.getByText('Claim ID').click();
  const success = page.getByRole('dialog', { name: 'This ID is yours!' });
  await expect(success.getByLabel('Copy Connect ID')).toHaveText(id);
  await success.getByText('Continue').click();
  await page.getByRole('dialog', { name: 'You’re all set!' }).getByText('Continue').click();
  const caller = await browser.newPage({ permissions: ['microphone'] });
  try {
    await caller.goto('/');
    await caller.getByLabel('Your name').fill('Guest caller');
    await caller.getByLabel('Connect ID to call').fill(id);
    await caller.getByText('Call', { exact: true }).click();
    await page.getByLabel('Accept', { exact: true }).click();
    await expect(caller.getByText('Connected', { exact: true })).toBeVisible({ timeout: 15000 });
    await caller.getByText('Hang up').click();
    await expect(page.locator('.call-panel')).toHaveCount(0);
  } finally { await caller.close(); }
  const connected = async p => {
    await expect(p.locator('header[data-connected="true"]')).toBeVisible();
    await p.getByLabel('Account menu').click();
    await expect(p.getByText(id, { exact: true })).toBeVisible();
  };
  const login = async p => {
    await p.getByText('Sign In', { exact: true }).click();
    await p.locator('input[name="connectId"]').fill(id);
    await p.locator('input[name="password"]').fill(password);
    await p.getByRole('button', { name: 'Sign in', exact: true }).click();
  };
  await connected(page);
  const other = await browser.newPage();
  try {
    await other.goto('/');
    await login(other);
    await other.getByRole('dialog', { name: 'You’re all set!' }).getByText('Continue').click();
    await connected(other);
    await page.getByText('Sign out').click();
    await login(page);
    await connected(page);
    await expect(other.locator('header[data-connected="true"]')).toBeVisible();
  } finally { await other.close(); }
});
