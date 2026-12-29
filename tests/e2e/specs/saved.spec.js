import { test, expect } from '@playwright/test';
import { openApp } from '../support/app.js';
import { classicUi } from '../drivers/classic.js';
import { nextUi } from '../drivers/next/index.js';
import { cmd } from '../support/protocol.js';

const SPLIT = 'Great Americano XL (Split-Temp)'; // curated: 40 ml coffee at Max, then 160 ml water at Warm
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('notpresso_saved_recipes_v3')));
const storedNames = async (page) => (await stored(page)).map((r) => r.name);

async function openLibrary(page) {
  const app = await openApp(page);
  await app.ui.goTab('saved');
  return app;
}

test('saved split recipe brews coffee, then water after Ready', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await machine.clearWrites();
  await ui.goTab('saved');

  await ui.brewLibraryItem(SPLIT);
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
  await ui.goTab('saved');

  await ui.setLibraryTemp(SPLIT, 0);
  await ui.brewLibraryItem(SPLIT);
  await expect.poll(() => machine.writes()).toEqual([
    cmd('01 10 08 00 00 01 00 28 02 00 a0'), // 40 ml coffee + 160 ml water, one recipe
    cmd('03 05 07 04 00 00 00 00 00 07'),    // brew at Hot (0)
  ]);
});

test('a recipe saved on Custom is listed in the library', async ({ page }) => {
  const { ui } = await openApp(page);
  await ui.goTab('custom');
  await ui.setCustomAmounts(40, 160);
  await ui.saveCustom('Test Americano');
  await ui.goTab('saved');
  await ui.expectLibraryItem('Test Americano');
});

test('the library lists every recipe with its details, following the temperature pick', async ({ page }) => {
  const { ui } = await openLibrary(page);
  expect(await ui.libraryCount()).toBe(12);
  await ui.expectLibraryDetails(SPLIT, /^40ml coffee \+ 160ml water \(200ml\) • Split: .*90°C.*80°C • Coffee→Water$/);
  await ui.setLibraryTemp(SPLIT, 0);
  await ui.expectLibraryDetails(SPLIT, /^40ml coffee \+ 160ml water \(200ml\) • Hot ~85°C • Coffee→Water$/);
});

test('deleting a saved recipe removes it only after confirmation', async ({ page }) => {
  const { ui } = await openLibrary(page);

  await ui.deleteLibraryItem(SPLIT, { accept: false });
  await ui.expectLibraryItem(SPLIT);
  expect(await storedNames(page)).toContain(SPLIT);

  await ui.deleteLibraryItem(SPLIT);
  await ui.expectLibraryItemGone(SPLIT);
  await ui.expectToast('Recipe deleted');
  expect(await ui.libraryCount()).toBe(11);
  expect(await storedNames(page)).not.toContain(SPLIT);
});

test('renaming changes only the name, and refuses an empty one', async ({ page }) => {
  const { ui } = await openLibrary(page);
  const before = await stored(page);

  await ui.renameLibraryItem('Water Lazy Hot Pots', '   ');
  await ui.expectToast('Please enter a recipe name');
  expect(await stored(page)).toEqual(before);
  await page.keyboard.press('Escape');

  await ui.renameLibraryItem('Water Lazy Hot Pots', '  Tea <b>pot</b>  ');
  await ui.expectToast('Renamed to "Tea <b>pot</b>"');
  await ui.expectLibraryItem('Tea <b>pot</b>');
  expect(await stored(page)).toEqual(before.map((r) => (r.name === 'Water Lazy Hot Pots' ? { ...r, name: 'Tea <b>pot</b>' } : r)));
});

test('restoring the curated favorites replaces the library only after confirmation', async ({ page }) => {
  const { ui } = await openLibrary(page);
  const curated = await stored(page);
  await ui.deleteLibraryItem(SPLIT);
  await ui.expectLibraryItemGone(SPLIT);

  await ui.restoreCurated({ accept: false });
  await ui.expectLibraryItemGone(SPLIT);

  await ui.restoreCurated();
  await ui.expectLibraryItem(SPLIT);
  await ui.expectToast('Restored Nespresso app favorites!');
  expect(await stored(page)).toEqual(curated);
});

test('a cycle saved after restoring favorites does not overwrite a restored recipe', async ({ page }) => {
  const { ui } = await openLibrary(page);
  const curated = await stored(page);
  await ui.editLibraryItem('Pre-Infusion Bloom Espresso (15ml → 10s → 30ml)');
  await ui.goTab('saved');
  await ui.restoreCurated();
  await ui.expectToast('Restored Nespresso app favorites!');
  await ui.goTab('bloom');
  await ui.saveCycle('bloom', 'Mine');
  await ui.expectToast('Saved "Mine"');
  expect((await stored(page)).slice(1)).toEqual(curated);
});

test('library reorders by dragging the handle, and the order is saved', async ({ page }) => {
  const { ui } = await openLibrary(page);
  await ui.dragLibraryAbove('Water Lazy Hot Pots', 'Water Lungo Extra Hot');
  await expect.poll(async () => (await storedNames(page)).slice(0, 2)).toEqual(['Water Lazy Hot Pots', 'Water Lungo Extra Hot']);
  await ui.expectToast('Moved "Water Lazy Hot Pots"');
});

test('edit and new recipe lead to Custom', async ({ page }) => {
  const { ui } = await openLibrary(page);
  await ui.editLibraryItem(SPLIT);
  await ui.expectTab('custom');
  await ui.goTab('saved');
  await ui.craftNewRecipe();
  await ui.expectTab('custom');
});

test('an emptied library says so', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('notpresso_saved_recipes_v3', '[]'));
  const { ui } = await openLibrary(page);
  await ui.expectLibraryEmpty();
  expect(await ui.libraryCount()).toBe(0);
});

test('a library changed here loads the same in the other UI', async ({ page }) => {
  const { ui, machine } = await openLibrary(page);
  await ui.renameLibraryItem('Water Lazy Hot Pots', 'Teapot');
  await ui.deleteLibraryItem(SPLIT);
  await ui.expectLibraryItemGone(SPLIT);
  const saved = await stored(page);

  const other = (test.info().project.metadata.ui === 'next' ? classicUi : nextUi)(page, machine);
  await other.open();
  await other.goTab('saved');
  await other.expectLibraryItem('Teapot');
  await other.expectLibraryItemGone(SPLIT);
  expect(await other.libraryCount()).toBe(11);
  expect(await stored(page)).toEqual(saved);
});
