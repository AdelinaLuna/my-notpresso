import { test, expect } from '@playwright/test';
import { openApp } from '../support/app.js';
import { b } from '../support/protocol.js';

const cmd = (spaced) => ({ c: '3a42', hex: b(spaced) });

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
