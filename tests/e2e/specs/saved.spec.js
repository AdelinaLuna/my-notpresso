import { test, expect } from '@playwright/test';
import { openApp } from '../support/app.js';
import { b } from '../support/protocol.js';

const cmd = (spaced) => ({ c: '3a42', hex: b(spaced) });

async function saveSplitRecipe(ui, name) {
  await ui.goTab('custom');
  await ui.setCustomAmounts(40, 160); // defaults: coffee Max (2), water Warm (1)
  await ui.saveCustom(name);
  await ui.goTab('saved');
  await ui.expectLibraryItem(name);
}

test('saved split recipe brews coffee, then water after Ready', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await machine.clearWrites();
  await saveSplitRecipe(ui, 'Test Americano');

  await ui.brewLibraryItem('Test Americano');
  await expect.poll(() => machine.writes()).toEqual([
    cmd('01 10 08 00 00 01 00 28 00 00 00'), // 40 ml coffee at Max (2)
    cmd('03 05 07 04 00 00 00 00 02 07'),
  ]);

  await machine.pushStatus({ state: 4 });
  await machine.pushStatus({ state: 2 });
  await expect.poll(() => machine.writes()).toEqual([
    cmd('01 10 08 00 00 01 00 28 00 00 00'),
    cmd('03 05 07 04 00 00 00 00 02 07'),
    cmd('01 10 08 00 00 02 00 a0 00 00 00'), // 160 ml water at Warm (1)
    cmd('03 05 07 04 00 00 00 00 01 07'),
  ]);
});

test('temperature pill on a saved card brews the whole recipe at that temperature', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await machine.clearWrites();
  await saveSplitRecipe(ui, 'Test Americano');

  await ui.setLibraryTemp('Test Americano', 0);
  await ui.brewLibraryItem('Test Americano');
  await expect.poll(() => machine.writes()).toEqual([
    cmd('01 10 08 00 00 01 00 28 02 00 a0'), // 40 ml coffee + 160 ml water, one recipe
    cmd('03 05 07 04 00 00 00 00 00 07'),    // brew at Hot (0)
  ]);
});

test('deleting a saved recipe removes it after confirmation', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await saveSplitRecipe(ui, 'Test Americano');
  const before = await ui.libraryCount();

  await ui.deleteLibraryItem('Test Americano');
  await ui.expectLibraryItemGone('Test Americano');
  expect(await ui.libraryCount()).toBe(before - 1);
});
