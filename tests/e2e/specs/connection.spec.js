import { test, expect } from '@playwright/test';
import { openApp } from '../support/app.js';
import { b } from '../support/protocol.js';

test('connect authenticates with the default key and reads machine state', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();

  // Auth write: default key 82C15F832A864437, first byte forced to 0x8X.
  expect(await machine.writes()).toContainEqual({ c: '3a41', hex: b('82 c1 5f 83 2a 86 44 37') });
  await ui.expectMachineState('Ready');
});

test('water-tank fault shows next to the machine state', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();

  await machine.pushStatus({ tankEmpty: true });
  await ui.expectMachineState('Ready (Water Empty)');
});
