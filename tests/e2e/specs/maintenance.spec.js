import { test, expect } from '@playwright/test';
import { openApp } from '../support/app.js';
import { b, cmd } from '../support/protocol.js';

test('dial size read from the machine is shown', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await ui.goTab('machine');
  await machine.set({ dial: { 0: 25, 1: 40, 2: 95, 3: 25, 4: 125, 5: 200 } }); // changed on the machine
  await machine.clearWrites();

  await ui.readDialVolume(2);
  await ui.expectToast('Dial volume read: 95 ml');
  await ui.expectDialVolume(95);
  expect(await machine.writes()).toEqual([{ c: '3a14', hex: b('00 02') }]);
});

test('a calibration profile only previews while connected; saving writes it', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await ui.goTab('machine');
  await machine.clearWrites();

  await ui.applyAppCalibration(2);
  await ui.expectToast('Slider set to 80 ml for Dial 2 — press "Save to Dial"');
  await ui.expectDialVolume(80);
  expect(await machine.writes()).toEqual([]);
});

test('descaling steps can be walked without a connection', async ({ page }) => {
  const { ui } = await openApp(page);
  await ui.goTab('machine');

  await ui.expectDescaleStep('Step 1 of 8 — Empty Tray & Capsule Bin');
  await ui.stepDescale('next');
  await ui.expectDescaleStep('Step 2 of 8 — Mix Descaling Solution');
  await ui.stepDescale('prev');
  await ui.expectDescaleStep('Step 1 of 8 — Empty Tray & Capsule Bin');
  for (let i = 0; i < 8; i += 1) await ui.stepDescale('next');
  await ui.expectDescaleStep('Descaling Complete ✓');
  await ui.stepDescale('reset');
  await ui.expectDescaleStep('Step 1 of 8 — Empty Tray & Capsule Bin');
  await ui.prepareDescale();
  await ui.expectDescalePrep(/^Offline checklist ready • Configured hardness: Level 3: Hard .*\(1500 cups interval\)/);
});

test('offline descale prep reports the hardness picked on Machine, before it is saved', async ({ page }) => {
  const { ui } = await openApp(page);
  await ui.goTab('machine');
  await ui.pickWaterHardness(1); // not written: the machine still reports its own level
  await ui.prepareDescale();
  await ui.expectDescalePrep(/^Offline checklist ready • Configured hardness: Level 1: Soft .*\(3000 cups interval\)/);
});

test('connected descale prep reports the level read from the machine, not an unsaved pick', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await ui.goTab('machine');
  await machine.set({ hardness: 2 }); // machine-side change the app has not read
  await ui.pickWaterHardness(1);
  await ui.prepareDescale();
  await ui.expectDescalePrep(/^BLE Ready • .* • Level 2: Medium .*\(2000 cups\) • /);
});

test('descaling preparation clears timers, then the guide follows the machine', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await ui.goTab('machine');
  await machine.clearWrites();

  await ui.prepareDescale();
  await ui.expectDescalePrep(/^BLE Ready • Timers cleared • Slider: Closed ✓ • Bin: OK ✓ • Level 3: Hard .*\(1500 cups\) • Flag: OK ✓$/);
  expect(await machine.writes()).toEqual([cmd('03 06 01 02')]);

  await machine.pushStatus({ state: 6 }); // descaling pass
  await ui.expectDescaleStep('Step 5 of 8 — Run Descaling Pass (Acid)');
  await machine.pushStatus({ state: 3, tankEmpty: true });
  await ui.expectDescaleStep('Step 6 of 8 — Rinse Tank, Tray & Support');
  await ui.expectToast('Tank emptied! Rinse parts & refill 1.2 L fresh water (Steps 6–7).');
  await machine.pushStatus({ state: 6 }); // rinse pass
  await ui.expectDescaleStep('Step 8 of 8 — Run Rinse Cycle & Auto-Off');
  await machine.pushStatus({ state: 9 });
  await ui.expectDescaleStep('Descaling Complete ✓');
});
