import { test, expect } from '@playwright/test';
import { openApp } from '../support/app.js';
import { b, cmd } from '../support/protocol.js';

test('scheduled espresso writes the timer, reads it back, and cancel clears it', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await ui.goTab('brew');
  await machine.clearWrites();

  await ui.scheduleBrew('1', '900'); // Espresso in 15 min, temp Hot (0)
  await expect.poll(() => machine.writes()).toEqual([cmd('03 05 07 04 00 00 03 84 00 01')]);
  await ui.expectScheduleBadge('In 15m');

  await ui.readSchedule();
  await ui.expectScheduleBadge('In 15m (0x01)');

  await ui.cancelSchedule();
  await expect.poll(() => machine.writes()).toEqual([
    cmd('03 05 07 04 00 00 03 84 00 01'),
    cmd('03 06 01 02'),
  ]);
  await ui.expectScheduleBadge('Idle');
  await ui.readSchedule();
  await ui.expectScheduleBadge('No Timer');
});

test('dial size for Lungo is written to the machine and read back', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await ui.goTab('machine');
  await machine.clearWrites();

  await ui.setDialVolume(2, 90);
  await ui.expectToast('Saved 90 ml to rotary dial!'); // shown only after the machine reads 90 back
  expect(await machine.writes()).toContainEqual({ c: '3a14', hex: b('00 02') });
  expect(await machine.writes()).toContainEqual({ c: '3a24', hex: b('00 5a ff ff') });
});

test('capsule stock and low-stock threshold are written and shown', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await ui.goTab('machine');
  await machine.clearWrites();

  await ui.setStock(42);
  await ui.expectToast('Capsule stock set to 42!');
  await ui.expectStockCounter('42 caps');
  await machine.set({ stock: 17 }); // machine-side change the app has not seen
  await ui.readStock();
  await ui.expectStockCounter('17 caps');

  await ui.setStockThreshold(7);
  await ui.expectStockThreshold('7 caps');
  await ui.disableStock();
  await ui.expectStockCounter('Disabled');

  expect(await machine.writes()).toEqual([
    { c: '3a15', hex: b('00 2a') },
    { c: '3a25', hex: b('00 07') },
    { c: '3a15', hex: b('ff ff') },
  ]);
});

test('auto-off and water hardness are written without clobbering each other', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await ui.goTab('machine');
  await machine.clearWrites();

  await ui.setStandbyDelay(7200);
  await ui.expectToast('Auto-off timer set to 120 min!');
  await ui.setWaterHardness(4);
  await ui.expectToast('Water hardness set to Level 4!');

  // 0xFF in the unchanged field keeps the other setting.
  expect(await machine.writes()).toEqual([
    { c: '3a44', hex: b('1c 20 ff') },
    { c: '3a44', hex: b('ff ff 04') },
  ]);
  await machine.set({ standby: 1800, hardness: 2 }); // machine-side change the app has not seen
  await ui.readUserSettings();
  await ui.expectSettingsSelects(1800, 2);
});

test('factory reset needs confirmation; accepting sends the reset command', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await machine.clearWrites();

  await ui.bleFactoryReset({ accept: false });
  await ui.closeSettings();
  expect(await machine.writes()).toEqual([]);

  await ui.bleFactoryReset({ accept: true });
  await expect.poll(() => machine.writes()).toEqual([cmd('03 07 00')]);
  await ui.expectToast('Factory Reset command sent!');
});

test('diagnostics show what the machine reports', async ({ page }) => {
  const { ui, machine } = await openApp(page, { stock: 12 });
  await ui.connect();
  await ui.goTab('machine');
  await ui.expectDiagnostics({
    serial: 'FAKE-EN350G-0001', firmware: 'FW 1.44 (BLE 0.9) / HW 1.0', slider: 'Closed', pairing: 'Auth OK • 12', descale: 'OK',
  });
  await machine.pushSlider(true);
  await machine.pushStatus({ descale: true, sliderOpen: true });
  await ui.expectDiagnostics({ slider: 'Open', descale: 'Descale Needed!' });
});

test('fault history selects the slot and shows the record', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await ui.goTab('machine');
  await machine.clearWrites();
  await machine.push('3a23', b('07 30 02'));

  await ui.readFaultSlot(4);
  await ui.expectFaultRecord('Slot 4: #7 ERROR (sub 0x02)');
  expect(await machine.writes()).toEqual([{ c: '3a13', hex: '04' }]);
});

test('the 5-shot rinse runs three lungos and two hot waters', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await ui.goTab('machine');
  await machine.clearWrites();

  await ui.startRinse();
  for (let shot = 1; shot <= 5; shot += 1) {
    await expect.poll(async () => (await machine.writes()).length).toBe(shot);
    await machine.pushStatus({ state: 4 });
    await machine.pushStatus({ state: 2 });
  }
  await ui.expectRinseBadge('Complete ✓');
  const lungo = cmd('03 05 07 04 00 00 00 00 00 02');
  const hotWater = cmd('03 05 07 04 00 00 00 00 00 04');
  expect(await machine.writes()).toEqual([lungo, lungo, lungo, hotWater, hotWater]);
});

test('a rejected command stays in the LED banner until the next telemetry', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await machine.pushStatus();
  await ui.expectLedBanner('Steady Lights — Machine is Ready');

  await machine.pushCommandResponse(0x24, 0x04);
  await ui.expectLedBanner('Brew Command Rejected by Machine', 'Obstacle detected in slider or brewing unit!');
  await machine.pushStatus();
  await ui.expectLedBanner('Steady Lights — Machine is Ready');
});

test('the LED banner leads to the descaling guide when descaling is due', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await machine.pushStatus({ descale: true });
  await ui.expectLedBanner('Brew ON • Maintenance LED Slow Blinking');
  await ui.openDescaleGuide();
});

test('the lockout warning shows on the other tabs too', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await machine.pushStatus({ state: 7 });
  await machine.pushStatus({ state: 9 });
  for (const tab of ['brew', 'saved', 'machine']) {
    await ui.goTab(tab);
    await ui.expectLockoutCountdown(/^(09:5\d|10:00)$/);
  }
});

// New UI only: each hardness option carries the fH, dH, mg/l and cups figures the Classic dropdown shows.
test('the water hardness options show the fH, dH, mg/l and cups of each level', async ({ page }) => {
  test.skip(test.info().project.metadata.ui !== 'next', 'new UI only');
  const { ui } = await openApp(page);
  await ui.goTab('machine');
  await expect(page.locator('#waterHardness m3e-option')).toHaveText([
    'Level 0: Very Soft (<5 °fH / <3 °dH / < 50 mg/l) • 4000 cups',
    'Level 1: Soft (>7 °fH / >4 °dH / > 70 mg/l) • 3000 cups',
    'Level 2: Medium (>13 °fH / >7 °dH / > 130 mg/l) • 2000 cups',
    'Level 3: Hard (Default, >25 °fH / >14 °dH / > 250 mg/l) • 1500 cups',
    'Level 4: Very Hard (>38 °fH / >21 °dH / > 380 mg/l) • 1000 cups',
  ]);
});
