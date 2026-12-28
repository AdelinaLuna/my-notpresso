// Settings, logs and manual parity (#44). Each scenario runs against both UIs through the page driver.
import { test, expect } from '@playwright/test';
import { openApp } from '../support/app.js';
import { b, cmd } from '../support/protocol.js';

const storedKey = (page) => page.evaluate(() => localStorage.getItem('notpresso_auth_key'));

test('a saved auth key is validated, stored and used on the next connect', async ({ page }) => {
  const { ui, machine } = await openApp(page, { authKey: '823456789abcdef0' });
  await ui.openSettings();
  await ui.expectAuthKeyField('82C15F832A864437');

  await ui.saveRejectedAuthKey('1234', /16-character BLE Auth Key/);
  expect(await storedKey(page)).toBeNull();

  await ui.saveAuthKey('12:34:56:78:9a:bc:de:f0');
  await ui.expectToast('Saved Auth Key: 823456789ABCDEF0');
  expect(await storedKey(page)).toBe('823456789ABCDEF0');

  await ui.openSettings();
  await ui.expectAuthKeyField('823456789ABCDEF0');
  await ui.closeSettings();
  await ui.connect();
  expect(await machine.writes()).toContainEqual({ c: '3a41', hex: b('82 34 56 78 9a bc de f0') });
});

test('pairing a new key while connected runs the onboarding writes with that key', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await machine.clearWrites();

  await ui.openSettings();
  await ui.pairNewKey();
  await expect.poll(() => machine.writes()).toHaveLength(3);
  const key = await storedKey(page);
  expect(key).toMatch(/^8[0-9A-F]{15}$/);
  expect(await machine.writes()).toEqual([
    { c: '3a61', hex: '01' },
    { c: '3a41', hex: key.toLowerCase() },
    { c: '3a61', hex: '00' },
  ]);
  await ui.expectToast(`Onboarding complete! Key: ${key}`);
  await ui.expectAuthKeyField(key);
});

test('pairing a new key while disconnected only stores it', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.openSettings();
  await ui.pairNewKey();
  const key = await storedKey(page);
  await ui.expectToast(`Generated ${key}! Now tap Connect.`);
  expect(await machine.writes()).toEqual([]);
});

test('factory reset while disconnected neither asks nor writes', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.openSettings();
  await ui.pressFactoryReset();
  await ui.expectToast('Please connect to the machine first!');
  await ui.expectNoFactoryResetDialog();
  expect(await machine.writes()).toEqual([]);
});

test('logs can be copied and cleared', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const { ui } = await openApp(page);
  await ui.connect();
  await ui.openLogs();
  await ui.expectLog('Writing 8-byte Auth Key to 06aa3a41');

  await ui.copyLogs();
  await ui.expectToast('Logs copied to clipboard');
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(/^\[\d\d:\d\d:\d\d\] /m);
  expect(copied).toContain('Writing 8-byte Auth Key to 06aa3a41');
  expect(copied.split('\n').length).toBeGreaterThan(10);

  await ui.clearLogs();
  await ui.expectClearLogsLabel('Clear 0 Events');
  await ui.copyLogs();
  await ui.expectToast('No logs to copy');
});

test('the manual filters by section, searches every section and shows PDF pages', async ({ page }) => {
  const { ui } = await openApp(page);
  const all = ['specs', 'overview', 'brew', 'settings', 'hardness', 'descaling', 'troubleshooting'];
  await ui.openManual();
  await ui.expectManualSections(all);

  await ui.jumpManual('descaling');
  await ui.expectManualSections(['descaling']);
  await ui.searchManual('LUNGO'); // a search ignores the chosen section
  await ui.expectManualSections(['overview', 'brew', 'settings']);
  await ui.searchManual('no such words');
  await ui.expectManualSections([]);
  await ui.searchManual('');
  await ui.expectManualSections(['descaling']);

  await ui.showManualPdf();
  await ui.expectManualPdfPage(19);
  await ui.jumpManual('troubleshooting');
  await ui.expectManualPdfPage(21);
  await ui.closeManual();

  await ui.openManual(); // the PDF view is remembered, page and section start over
  await ui.expectManualPdfPage(1);
});

test.describe('new UI only', () => {
  test.skip(() => test.info().project.metadata.ui !== 'next', 'Classic has no such behaviour');

  test('Back and Escape on the factory reset dialog write nothing', async ({ page }) => {
    const { ui, machine } = await openApp(page);
    await ui.connect();
    await machine.clearWrites();
    await ui.openSettings();
    const dialog = page.locator('m3e-dialog[alert]');
    for (const dismiss of [() => page.goBack(), () => page.keyboard.press('Escape')]) {
      await ui.pressFactoryReset();
      await expect(dialog).toHaveJSProperty('open', true);
      await expect(dialog).toContainText('clears the stored pairing key');
      await dismiss();
      await expect(dialog).toHaveCount(0);
    }
    await page.keyboard.press('Enter'); // focus is back on the reset button: this may ask again, never write
    expect(await machine.writes()).toEqual([]);
  });

  test('Escape closes the manual and leaves the sheet under it', async ({ page }) => {
    const { ui } = await openApp(page);
    await ui.openManual();
    await page.keyboard.press('Escape');
    await expect(page.locator('#manual')).toHaveCount(0);
    await expect(page.locator('#sheet-settings')).toHaveJSProperty('open', true);
  });

  test('another view can open the manual at a section and page', async ({ page }) => {
    await openApp(page);
    // The 'open-manual' contract (context.js), as the descaling guide will use it.
    await page.evaluate(async () => {
      const { mount } = await import('/src/ui/views/manual.js');
      let open;
      mount(document.querySelector('m3e-theme'), { on: (name, handler) => { open = handler; } });
      open({ section: 'descaling', page: 19 });
    });
    await expect(page.locator('#manual [data-manual-sec]:visible')).toHaveAttribute('data-manual-sec', 'descaling');
    await page.locator('#manual').getByRole('radio', { name: 'PDF view' }).click();
    await expect(page.locator('#manual iframe')).toHaveAttribute('src', /#page=19$/);
  });

  test('paging the PDF adds no history: one Back closes the manual, the next the sheet', async ({ page }) => {
    const { ui } = await openApp(page);
    await ui.openManual();
    await ui.showManualPdf();
    for (const section of ['specs', 'overview', 'descaling']) await ui.jumpManual(section);
    await page.goBack();
    await expect(page.locator('#manual')).toHaveCount(0);
    await expect(page.locator('#sheet-settings')).toHaveJSProperty('open', true);
    await page.goBack();
    await expect(page.locator('#sheet-settings')).toHaveJSProperty('open', false);
    await page.goBack(); // nothing else was left in history
    expect(page.url()).toBe('about:blank');
  });

  test('the app bar opens the manual where the title leaves room for the button', async ({ page }) => {
    await openApp(page);
    const button = page.locator('#btnManual');
    await expect(button).toBeVisible({ visible: page.viewportSize().width >= 400 });
    await page.setViewportSize({ width: 412, height: 915 });
    await button.click();
    await expect(page.locator('#manual')).toHaveJSProperty('open', true);
  });

  test.describe('offline', () => {
    test.use({ serviceWorkers: 'allow' });

    test('the manual reads and its PDF is served with the network off', async ({ page, context }) => {
      const { ui } = await openApp(page);
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 15000 });
      await context.setOffline(true);
      await page.reload();
      await page.waitForFunction(() => customElements.get('m3e-dialog'));
      await ui.openManual();
      await ui.expectManualSections(['specs', 'overview', 'brew', 'settings', 'hardness', 'descaling', 'troubleshooting']);
      const pdf = await page.evaluate(async () => {
        const res = await fetch('documentation/NespressoExpertEN350G.pdf');
        return { ok: res.ok, size: (await res.arrayBuffer()).byteLength };
      });
      expect(pdf.ok).toBe(true);
      expect(pdf.size).toBeGreaterThan(1_000_000);
    });
  });
});
