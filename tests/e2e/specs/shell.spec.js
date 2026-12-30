// Behaviour of the new app shell only (no Classic counterpart).
import { test, expect } from '@playwright/test';
import { openApp } from '../support/app.js';

const TABS = ['brew', 'craft', 'saved', 'machine'];
const navItem = (page, tab) => page.locator(`m3e-nav-item[data-tab="${tab}"]:visible`);
const theme = (page) => page.locator('m3e-theme');
const settingsSheet = (page) => page.locator('#sheet-settings');
const logsSheet = (page) => page.locator('#sheet-logs');
const isOpen = (locator, open) => expect(locator).toHaveJSProperty('open', open);
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

async function hold(page, locator, ms) {
  await locator.hover();
  await page.mouse.down();
  await page.clock.runFor(ms);
  await page.mouse.up();
}

for (const [width, height, nav] of [[360, 374, 'navBar'], [412, 915, 'navBar'], [1280, 800, 'navRail']]) {
  test(`four tabs switch with the ${nav} at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openApp(page);
    await expect(page.locator(`#${nav} m3e-nav-item`)).toHaveCount(4);
    await expect(page.locator('m3e-nav-item:visible')).toHaveCount(4); // only one of bar and rail shows
    await expect(page.locator('#tab-brew')).toBeVisible();
    for (const tab of [...TABS].reverse()) {
      await navItem(page, tab).click();
      await expect(navItem(page, tab)).toHaveAttribute('selected', '');
      for (const other of TABS) await expect(page.locator(`#tab-${other}`)).toBeVisible({ visible: other === tab });
      expect(await overflow(page)).toBeLessThanOrEqual(0);
    }
    // Both navigations share the selection.
    await expect(page.locator('m3e-nav-item[data-tab="brew"][selected]')).toHaveCount(2);
  });
}

test('faults stay visible on every tab', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await machine.pushStatus({ binFull: true, sliderOpen: true, stock: 3 });
  for (const tab of TABS) {
    await navItem(page, tab).click();
    await ui.expectMachineState('Ready (Bin Full, Slider Open, Stock Low)');
    await expect(page.locator('#appBar')).toHaveAttribute('data-health', 'error');
  }
  await machine.pushStatus({ descale: true });
  await ui.expectMachineState('Ready (Descale)');
  await expect(page.locator('#appBar')).toHaveAttribute('data-health', 'warning');
  await machine.pushStatus({});
  await expect(page.locator('#appBar')).toHaveAttribute('data-health', 'ok');
});

test('the top bar follows stock and threshold writes', async ({ page }) => {
  const { ui } = await openApp(page);
  await ui.connect();
  await navItem(page, 'machine').click();
  await ui.setStock(5);
  await ui.expectMachineState('Ready (Stock Low)');
  await ui.setStockThreshold(2);
  await ui.expectMachineState('Ready');
  await ui.setStockThreshold(20);
  await ui.expectMachineState('Ready (Stock Low)');
  await ui.disableStock();
  await ui.expectMachineState('Ready');
});

test('the connect button disconnects again', async ({ page }) => {
  const { ui } = await openApp(page);
  await ui.connect();
  await expect(page.locator('#btnConnect')).toHaveText('Disconnect');
  await page.locator('#btnConnect').click();
  await expect(page.locator('#appBar')).toHaveAttribute('data-connection', 'disconnected');
  await expect(page.locator('#btnConnect')).toHaveText('Connect');
});

test('theme follows the system in Auto, and a chosen scheme survives reload', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await openApp(page);
  await expect(theme(page)).toHaveAttribute('scheme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(theme(page)).toHaveAttribute('scheme', 'dark');

  await page.locator('#btnSettings').click();
  const choice = (scheme) => page.locator(`m3e-button[data-scheme="${scheme}"]`);
  await choice('light').click();
  await expect(theme(page)).toHaveAttribute('scheme', 'light');
  await expect(choice('light')).toHaveAttribute('selected', '');
  await choice('light').click(); // tapping the chosen one must not unselect it
  await expect(choice('light')).toHaveAttribute('selected', '');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('notpresso_m3_prefs')))).toEqual({ scheme: 'light' });

  await page.reload();
  await expect(theme(page)).toHaveAttribute('scheme', 'light');
  await page.locator('#btnSettings').click();
  await choice('auto').click();
  await expect(theme(page)).toHaveAttribute('scheme', 'dark');
});

test('an unreadable saved theme falls back to dark', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.addInitScript(() => localStorage.setItem('notpresso_m3_prefs', '{broken'));
  await openApp(page);
  await expect(theme(page)).toHaveAttribute('scheme', 'dark');
});

test('theme falls back to dark when the system scheme or the saved choice is unreadable', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.addInitScript(() => {
    localStorage.setItem('notpresso_m3_prefs', '{"scheme":"bogus"}');
    const real = window.matchMedia.bind(window);
    window.matchMedia = (q) => (q.includes('prefers-color-scheme') ? real('not all') : real(q));
  });
  await openApp(page);
  await expect(theme(page)).toHaveAttribute('scheme', 'dark');
  await page.locator('#btnSettings').click();
  await page.locator('m3e-button[data-scheme="auto"]').click();
  await expect(theme(page)).toHaveAttribute('scheme', 'dark'); // Auto, with no readable system scheme
});

test('the page and an open sheet are no wider than the viewport at 412px and 360px', async ({ page }) => {
  await openApp(page);
  await page.locator('#btnSettings').click();
  await isOpen(settingsSheet(page), true);
  for (const width of [412, 360]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await overflow(page), `page at ${width}px`).toBeLessThanOrEqual(0);
    const right = () => settingsSheet(page).evaluate((sheet) => sheet.getBoundingClientRect().right);
    await expect.poll(right, `sheet at ${width}px`).toBeLessThanOrEqual(width);
  }
});

test('Android Back closes the settings sheet without leaving the app', async ({ page }) => {
  await openApp(page);
  await page.locator('#btnSettings').click();
  await isOpen(settingsSheet(page), true);
  await page.goBack();
  await isOpen(settingsSheet(page), false);
  expect(new URL(page.url()).pathname).toBe('/');
});

test('closing a sheet from the UI leaves no history entry behind', async ({ page }) => {
  await openApp(page);
  for (let i = 0; i < 2; i++) {
    await page.locator('#btnSettings').click();
    await isOpen(settingsSheet(page), true);
    await settingsSheet(page).getByRole('button', { name: 'Close' }).click();
    await isOpen(settingsSheet(page), false);
  }
  await page.goBack(); // the page before the app
  expect(page.url()).toBe('about:blank');
});

test('a sheet opened from a sheet replaces it, and one Back returns to the app', async ({ page }) => {
  await openApp(page);
  await page.locator('#btnSettings').click();
  await page.getByRole('button', { name: 'BLE logs', exact: true }).click();
  await isOpen(logsSheet(page), true);
  await isOpen(settingsSheet(page), false);
  await page.goBack();
  await isOpen(logsSheet(page), false);
  await page.goBack();
  expect(page.url()).toBe('about:blank');
});

test('holding Settings for 3 s opens the logs, a short press opens Settings', async ({ page }) => {
  await page.clock.install();
  await openApp(page);
  await hold(page, page.locator('#btnSettings'), 3100);
  await isOpen(logsSheet(page), true);
  await isOpen(settingsSheet(page), false);
  await expect(logsSheet(page)).toContainText('initialized');
  await page.goBack();
  await isOpen(logsSheet(page), false);

  await hold(page, page.locator('#btnSettings'), 500);
  await isOpen(settingsSheet(page), true);
  await isOpen(logsSheet(page), false);
});

test('holding the logo for 3 s forces an update; letting go early does not', async ({ page }) => {
  await page.clock.install();
  await openApp(page);
  await hold(page, page.locator('#btnLogo'), 2000);
  await page.clock.runFor(3000);
  expect(page.url()).not.toContain('refresh=');

  await page.locator('#btnLogo').hover();
  await page.mouse.down();
  await page.clock.runFor(3100);
  await page.waitForURL(/\?refresh=\d+/);
});

test('the confirm dialog resolves by button, and Back cancels it', async ({ page }) => {
  await openApp(page);
  const ask = () => page.evaluate(async () => {
    const { confirmDialog } = await import('/src/ui/overlay.js');
    window.answer = undefined;
    confirmDialog({ title: 'Reset?', message: 'Sure?', confirmLabel: 'Reset' }).then((v) => { window.answer = v; });
  });
  const answer = () => page.evaluate(() => window.answer);
  const dialog = page.locator('m3e-dialog');

  await ask();
  await dialog.getByRole('button', { name: 'Reset' }).click();
  await expect.poll(answer).toBe(true);
  await expect(dialog).toHaveCount(0);

  await ask();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect.poll(answer).toBe(false);

  await ask();
  await isOpen(dialog, true);
  await page.goBack();
  await expect.poll(answer).toBe(false);
  expect(new URL(page.url()).pathname).toBe('/');
});

test('answering a dialog above a sheet leaves the sheet open', async ({ page }) => {
  await openApp(page);
  await page.locator('#btnSettings').click();
  await isOpen(settingsSheet(page), true);
  await page.evaluate(async () => {
    const { confirmDialog } = await import('/src/ui/overlay.js');
    confirmDialog({ title: 'Reset?', message: 'Sure?' });
  });
  await page.locator('m3e-dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('m3e-dialog')).toHaveCount(0);
  await isOpen(settingsSheet(page), true);
  await page.goBack();
  await isOpen(settingsSheet(page), false);
  expect(new URL(page.url()).pathname).toBe('/');
});

test('without Web Bluetooth, Connect explains why', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'bluetooth', { value: undefined }));
  await page.goto('/');
  await page.locator('#btnConnect').click();
  await expect(page.locator('m3e-dialog')).toContainText('Web Bluetooth API is not available');
  await page.locator('m3e-dialog').getByRole('button', { name: 'OK' }).click();
  await expect(page.locator('m3e-dialog')).toHaveCount(0);
});

test.describe('offline', () => {
  test.use({ serviceWorkers: 'allow' });

  test('the whole shell loads with the network off', async ({ page, context }) => {
    const errors = [];
    page.on('pageerror', (err) => errors.push(String(err)));
    await openApp(page);
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 15000 });
    await context.setOffline(true);
    await page.reload();
    await page.waitForFunction(() => customElements.get('m3e-nav-bar'));
    await navItem(page, 'machine').click();
    await expect(page.locator('#tab-machine')).toBeVisible();
    await page.locator('#btnSettings').click();
    await isOpen(settingsSheet(page), true);
    expect(errors).toEqual([]);
  });
});

test("a sheet's last item, scrolled to the end, clears a 56px browser toolbar", async ({ page }) => {
  await openApp(page);
  await page.locator('#btnSettings').click();
  await isOpen(settingsSheet(page), true);
  // How far the last item ends above the viewport's bottom edge, once the sheet has slid up.
  const clearance = () => settingsSheet(page).evaluate(async (sheet) => {
    await Promise.allSettled(sheet.getAnimations({ subtree: true }).map((a) => a.finished));
    const last = sheet.querySelector('.sheet-body > :last-child');
    last.scrollIntoView({ block: 'end' });
    // Short screens scroll the body: go all the way, past its padding.
    sheet.shadowRoot.querySelector('.body').scrollTop = 1e6;
    return window.innerHeight - last.getBoundingClientRect().bottom;
  });
  await expect.poll(clearance).toBeGreaterThanOrEqual(56);
});

// Drink icons and the brew animation: a Settings switch, off by default, stored in the M3 prefs beside the theme.
const prefs = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('notpresso_m3_prefs')));
const drinkIconSwitch = (page) => page.locator('#sheet-settings .setting-switch', { hasText: 'Drink icons' }).locator('m3e-switch');
const rememberSwitch = (page) => page.locator('#sheet-settings .setting-switch', { hasText: 'Remember last used' }).locator('m3e-switch');
const cardLine = (page, key) => page.locator(`.preset[data-drink="${key}"] .preset-sub`);
const HOT_WATER_DEFAULT = 'Clean Bypass Spout (Default 250 ml • Max 90°C)';
const HOT_WATER_LAST = 'Clean Bypass Spout (Last used 180 ml • Max 90°C)';

// Dispenses 180 ml from the expanded Hot Water card, then closes the brew sheet on Ready.
async function dispense180(ui, machine, page) {
  await ui.connect();
  await machine.clearWrites();
  await ui.expandPreset('hotwater');
  await ui.setPresetVolume('hotwater', 'water', 180);
  await ui.brewPresetTweaked('hotwater');
  await expect.poll(async () => (await machine.writes()).length).toBe(2); // recipe, then the brew: the start is tracked
  await machine.pushStatus({ state: 4 });
  await machine.pushStatus({ state: 2 });
  await ui.expectBrewSheetClosed();
}

test('drink icons are off by default, and the Settings switch shows them without a reload', async ({ page }) => {
  await openApp(page);
  await expect(page.locator('.preset[data-drink="americano"] .preset-icon')).toBeHidden();
  await page.locator('#btnSettings').click();
  await drinkIconSwitch(page).click();
  await page.locator('#sheet-settings').getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('.preset[data-drink="americano"] .preset-icon')).toHaveText('☕💧');
  await expect(page.locator('.preset[data-drink="hotwater"] .preset-icon')).toHaveText('💧');
  await expect(page.locator('.preset[data-drink="americano"] .preset-icon')).toHaveAttribute('aria-hidden', 'true');
  await expect(page.locator('.preset[data-drink="americano"] .preset-toggle')).toHaveAccessibleName(/^Americano Rotary Dial Preset/);
  expect(await prefs(page)).toEqual({ drinkIcons: true }); // nothing else was stored
});

test('the drink icon setting sits beside the theme, survives reload and keeps the theme choice', async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => localStorage.setItem('notpresso_m3_prefs', JSON.stringify({ scheme: 'light' })));
  await page.reload();
  await page.locator('#btnSettings').click();
  await drinkIconSwitch(page).click();
  expect(await prefs(page)).toEqual({ scheme: 'light', drinkIcons: true });
  await page.locator('#sheet-settings m3e-button[data-scheme="dark"]').click();
  expect(await prefs(page)).toEqual({ scheme: 'dark', drinkIcons: true });

  await page.reload();
  await expect(theme(page)).toHaveAttribute('scheme', 'dark');
  await expect(page.locator('.preset[data-drink="espresso"] .preset-icon')).toHaveText('☕');
  await page.locator('#btnSettings').click();
  await expect(drinkIconSwitch(page)).toHaveJSProperty('checked', true);
});

test('the Settings links go from the new UI to Classic and back', async ({ page }) => {
  await openApp(page);
  await expect(page.locator('a', { hasText: 'Switch to Classic UI' })).toHaveAttribute('href', './classic.html');
  await page.goto('classic.html');
  await expect(page.locator('a', { hasText: 'Switch to Material UI' })).toHaveAttribute('href', './index.html');
});

// Last used: a card that started a brew names it, until the brew is forgotten or the setting is off.
test('Last used: a dispensed volume replaces Default on its card, also after a reload, and Reset default forgets it', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await expect(cardLine(page, 'hotwater')).toHaveText(HOT_WATER_DEFAULT);
  await dispense180(ui, machine, page);
  await expect(cardLine(page, 'hotwater')).toHaveText(HOT_WATER_LAST);
  expect(await prefs(page)).toEqual({ lastUsed: { hotwater: { coffeeMl: 0, waterMl: 180, temp: 2 } } });

  await page.reload();
  await expect(cardLine(page, 'hotwater')).toHaveText(HOT_WATER_LAST);

  await ui.expandPreset('hotwater');
  await ui.resetPreset('hotwater');
  await expect(cardLine(page, 'hotwater')).toHaveText(HOT_WATER_DEFAULT);
  expect(await prefs(page)).toEqual({});
  await page.reload();
  await expect(cardLine(page, 'hotwater')).toHaveText(HOT_WATER_DEFAULT);
});

test('Last used: the one-tap button brews the remembered choice after a reload, with the same writes', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await dispense180(ui, machine, page);
  const dispensed = await machine.writes();
  await page.reload();
  await ui.connect();
  await machine.clearWrites();
  await page.locator('.preset[data-drink="hotwater"] .preset-quick').click();
  await expect.poll(() => machine.writes()).toEqual(dispensed);
  await expect(cardLine(page, 'hotwater')).toHaveText(HOT_WATER_LAST);
});

test('Last used: the switch off forgets every choice, stores nothing while off, and on again starts from the defaults', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await dispense180(ui, machine, page);
  await expect(cardLine(page, 'hotwater')).toHaveText(HOT_WATER_LAST);

  await page.locator('#btnSettings').click();
  await expect(rememberSwitch(page)).toHaveJSProperty('checked', true);
  await rememberSwitch(page).click();
  await page.locator('#sheet-settings').getByRole('button', { name: 'Close' }).click();
  await expect(cardLine(page, 'hotwater')).toHaveText(HOT_WATER_DEFAULT);
  expect(await prefs(page)).toEqual({ rememberLastUsed: false });

  await machine.clearWrites();
  await ui.setPresetVolume('hotwater', 'water', 180);
  await ui.brewPresetTweaked('hotwater');
  await expect.poll(async () => (await machine.writes()).length).toBe(2); // recipe, then the brew: the start is tracked
  await machine.pushStatus({ state: 4 });
  await machine.pushStatus({ state: 2 });
  await ui.expectBrewSheetClosed();
  await page.reload();
  await expect(cardLine(page, 'hotwater')).toHaveText(HOT_WATER_DEFAULT);
  expect(await prefs(page)).toEqual({ rememberLastUsed: false });
});

test('Last used: bad stored choices are ignored and the page still starts with its defaults', async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => localStorage.setItem('notpresso_m3_prefs', JSON.stringify({
    scheme: 'dark',
    lastUsed: { hotwater: { coffeeMl: 0, waterMl: 999, temp: 2 }, espresso: { coffeeMl: 40, waterMl: 0, temp: 9 } }
  })));
  await page.reload();
  await expect(cardLine(page, 'hotwater')).toHaveText(HOT_WATER_DEFAULT);
  await expect(cardLine(page, 'espresso')).not.toContainText('Last used');
  await expect(theme(page)).toHaveAttribute('scheme', 'dark');
});

test('the old /next/ address leads to the app at /', async ({ page }) => {
  await page.goto('/next/index.html'); // the static server has no directory index
  await page.waitForURL((url) => url.pathname === '/');
  await expect(navItem(page, 'brew')).toHaveCount(1);
});
