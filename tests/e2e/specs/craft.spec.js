import { test, expect } from '@playwright/test';
import { openApp } from '../support/app.js';
import { cmd } from '../support/protocol.js';

const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('notpresso_saved_recipes_v3')));
const withoutId = ({ id, ...record }) => record;

async function connected(page, options) {
  const app = await openApp(page, options);
  await app.ui.connect();
  await app.machine.clearWrites();
  return app;
}

test('the builder brews one recipe when both stages share a temperature', async ({ page }) => {
  const { ui, machine } = await connected(page);
  await ui.goTab('custom');
  await ui.setCustomAmounts(40, 160);
  await ui.expectCustomSummary({ total: '200 ml', profile: 'Americano (1:4.0)', action: /Start 2-Stage Split-Temp \(200 ml\)/ });
  await ui.setCustomTemp('water', 2);
  await ui.expectCustomSummary({ total: '200 ml', profile: 'Americano (1:4.0)', action: /Start Custom Extraction \(200 ml\)/ });

  await ui.brewCustom();
  await expect.poll(() => machine.writes()).toEqual([
    cmd('01 10 08 00 00 01 00 28 02 00 a0'),
    cmd('03 05 07 04 00 00 00 00 02 07'),
  ]);
});

test('swapping the builder stages pours water first, then coffee after Ready', async ({ page }) => {
  const { ui, machine } = await connected(page);
  await ui.goTab('custom');
  await ui.swapCustomStages();
  await ui.expectStageOrder('water');
  await ui.expectCustomSummary({ total: '200 ml', profile: 'Long Black (1:4.0)', action: /Split-Temp/ });
  await ui.brewCustom();
  const stage1 = [cmd('01 10 08 00 00 02 00 a0 00 00 00'), cmd('03 05 07 04 00 00 00 00 01 07')];
  await expect.poll(() => machine.writes()).toEqual(stage1);
  await machine.pushStatus({ state: 4 });
  await machine.pushStatus({ state: 2 });
  await expect.poll(() => machine.writes()).toEqual([
    ...stage1,
    cmd('01 10 08 00 00 01 00 28 00 00 00'),
    cmd('03 05 07 04 00 00 00 00 02 07'),
  ]);
});

test('Load Great Americano fills the builder', async ({ page }) => {
  const { ui } = await openApp(page);
  await ui.goTab('custom');
  await ui.loadGreatAmericano();
  await ui.expectToast('Loaded Great Americano XL (160ml @ Warm → 40ml @ Max)');
  await ui.expectCustomAmounts(40, 160);
  await ui.expectStageOrder('water');
});

test('steppers and quick volumes follow the machine limits and dial sizes', async ({ page }) => {
  const { ui } = await connected(page, { dial: { 0: 25, 1: 55, 2: 110, 3: 25, 4: 125, 5: 200 } });
  await ui.goTab('custom');
  await ui.quickVolume('coffee', 0);
  await ui.quickVolume('water', 0);
  await ui.stepCustom('coffee', 'more');
  await ui.stepCustom('water', 'more');
  await ui.expectCustomAmounts(15, 25);
  await ui.pressCustomSlider('coffee', 'ArrowLeft'); // 14 and 24 ml are not amounts the machine takes
  await ui.pressCustomSlider('water', 'ArrowLeft');
  await ui.expectCustomAmounts(15, 25);
  await ui.pressCustomSlider('coffee', 'ArrowRight');
  await ui.pressCustomSlider('water', 'ArrowRight');
  await ui.expectCustomAmounts(16, 26);
  await ui.pressCustomSlider('coffee', 'ArrowLeft');
  await ui.pressCustomSlider('water', 'ArrowLeft');
  await ui.stepCustom('coffee', 'less');
  await ui.stepCustom('water', 'less');
  await ui.expectCustomAmounts(0, 0);
  await ui.quickVolume('coffee', 55); // the machine's Espresso size
  await ui.quickVolume('water', 300);
  await ui.stepCustom('water', 'more');
  await ui.expectCustomAmounts(55, 300);
});

test('a recipe saved in the builder is stored as before, and Update changes it', async ({ page }) => {
  const { ui } = await openApp(page);
  await ui.goTab('custom');
  await ui.expectUpdateOffered(false);
  await ui.saveCustom('Morning');
  await ui.expectToast('Saved "Morning" to Library!');
  const record = {
    name: 'Morning', kind: 'custom', coffeeMl: 40, waterMl: 160, splitTemp: true, coffeeTemp: 2, waterTemp: 1, temp: 2, seq: 'coffee-first',
  };
  expect(withoutId((await saved(page))[0])).toEqual(record);
  const count = (await saved(page)).length;

  await ui.quickVolume('water', 200);
  await ui.updateCustom();
  await ui.expectToast('Updated "Morning"!');
  expect(withoutId((await saved(page))[0])).toEqual({ ...record, waterMl: 200 });
  expect(await saved(page)).toHaveLength(count);
});

test('editing a favorite loads it into the builder, and Update changes that entry', async ({ page }) => {
  const { ui } = await openApp(page);
  await ui.editFavorite('Espresso Medium Americano');
  await ui.expectToast('Loaded "Espresso Medium Americano" for editing');
  await ui.expectCustomName('Espresso Medium Americano');
  await ui.expectCustomAmounts(40, 120);
  const before = await saved(page);

  await ui.quickVolume('water', 200);
  await ui.updateCustom();
  const after = await saved(page);
  expect(after).toHaveLength(before.length);
  expect(after.find((r) => r.name === 'Espresso Medium Americano').waterMl).toBe(200);
});

test('the lungo bloom template runs as a two-stage macro', async ({ page }) => {
  const { ui, machine } = await connected(page);
  await ui.goTab('bloom');
  await ui.applyCycle('bloomLungo');
  await ui.expectCycle('bloom', [15, 12, 95]);
  await ui.startTwoStageBloom('bloom');
  await expect.poll(() => machine.writes()).toEqual([
    cmd('01 10 08 00 00 01 00 0f 00 00 00'),
    cmd('03 05 07 04 00 00 00 00 00 07'),
  ]);
});

test('the espresso bloom template runs as a water-pause soak', async ({ page }) => {
  const { ui, machine } = await connected(page);
  await ui.goTab('bloom');
  await ui.applyCycle('bloomEspresso');
  await ui.startWaterPause('bloom');
  const phase1 = [cmd('01 10 08 00 00 01 00 1e 00 00 00'), cmd('03 05 07 04 00 00 00 00 02 07')];
  await expect.poll(() => machine.writes()).toEqual(phase1);
  await ui.expectSoakVisible();
  await machine.pushStatus({ state: 4, tankEmpty: true });
  await ui.expectBrewSheet('Soaking / Blooming Capsule (10s)');
});

test('a cleaning cycle is saved as before, reopens from favorites and updates in place', async ({ page }) => {
  const { ui } = await openApp(page);
  await ui.goTab('bloom');
  await ui.applyCycle('cleaning');
  await ui.setCycleWait('cleaning', 120);
  await ui.saveCycle('cleaning', 'Deep clean');
  await ui.expectToast('Saved "Deep clean"');
  const record = { name: 'Deep clean', kind: 'bloom', phase1Ml: 40, waitSec: 120, phase2Ml: 130, temp: 2, mode: 'water-pause' };
  expect(withoutId((await saved(page))[0])).toEqual(record);
  const count = (await saved(page)).length;

  await ui.setCycleWait('cleaning', 30);
  await ui.goTab('brew');
  await ui.editFavorite('Deep clean');
  await ui.expectCycle('cleaning', [40, 120, 130]);
  await ui.setCycleWait('cleaning', 60);
  await ui.saveCycle('cleaning', 'Deep clean');
  await ui.expectToast('Updated "Deep clean"');
  expect(withoutId((await saved(page))[0])).toEqual({ ...record, waitSec: 60 });
  expect(await saved(page)).toHaveLength(count);
});

test('the cycle sliders and temperature are what gets saved', async ({ page }) => {
  const { ui } = await openApp(page);
  await ui.goTab('bloom');
  await ui.applyCycle('cleaning');
  await ui.pressCycleSlider('cleaning', 'phase1Ml', 'ArrowRight');
  await ui.pressCycleSlider('cleaning', 'waitSec', 'ArrowRight');
  await ui.pressCycleSlider('cleaning', 'phase2Ml', 'ArrowLeft');
  await ui.setCycleTemp('cleaning', 1);
  await ui.saveCycle('cleaning', 'Nudged');
  expect((await saved(page))[0]).toMatchObject({ phase1Ml: 41, waitSec: 65, phase2Ml: 129, temp: 1 });
});

test('scheduling "Current custom recipe" sends the recipe set in the builder', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await ui.goTab('custom');
  await ui.quickVolume('coffee', 25);
  await ui.stepCustom('coffee', 'more'); // 26 ml: no chip or default has it
  await ui.quickVolume('water', 200);
  await ui.swapCustomStages();
  await ui.goTab('brew');
  await machine.clearWrites();

  await ui.scheduleBrew('7', '900');
  await expect.poll(() => machine.writes()).toEqual([
    cmd('01 10 08 00 00 02 00 c8 01 00 1a'), // 200 ml water, then 26 ml coffee
    cmd('03 05 07 04 00 00 03 84 00 07'),
  ]);
});

test('the builder refuses an empty cup and a disconnected machine', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.goTab('custom');
  await ui.brewCustom();
  await ui.expectToast('Please connect to the machine first!');
  await ui.connect();
  await machine.clearWrites();
  await ui.quickVolume('coffee', 0);
  await ui.quickVolume('water', 0);
  await ui.brewCustom();
  await ui.expectToast('Set at least Coffee or Water volume above 0 ml!');
  expect(await machine.writes()).toEqual([]);
});

test('New recipe in the library drops the entry being edited', async ({ page }) => {
  const { ui } = await openApp(page);
  await ui.editFavorite('Pre-Infusion Bloom Espresso (15ml → 10s → 30ml)');
  await ui.goTab('brew');
  await ui.editFavorite('Espresso Medium Americano');
  await ui.goTab('saved');
  await ui.craftNewRecipe();
  await ui.expectUpdateOffered(false);
  await ui.expectCustomName('');

  await ui.goTab('brew');
  await ui.editFavorite('Pre-Infusion Bloom Espresso (15ml → 10s → 30ml)');
  await ui.goTab('saved');
  await ui.craftNewRecipe();
  const before = await saved(page);
  await ui.goTab('bloom');
  await ui.saveCycle('bloom', 'Second bloom');
  const after = await saved(page);
  expect(after).toHaveLength(before.length + 1);
  expect(after.slice(1)).toEqual(before);
});

// New UI only: Classic has one cycle form, so there is no second card to overwrite from.
test('a cycle card never overwrites the recipe loaded in the other one', async ({ page }) => {
  test.skip(test.info().project.metadata.ui !== 'next', 'new UI only');
  const { ui } = await openApp(page);
  await ui.editFavorite('Pre-Infusion Bloom Espresso (15ml → 10s → 30ml)');
  await ui.expectCycle('bloom', [15, 10, 30]);
  const before = await saved(page);
  await ui.saveCycle('cleaning', 'Weekly clean');
  const after = await saved(page);
  expect(after).toHaveLength(before.length + 1);
  expect(after.slice(1)).toEqual(before);
});

// New UI only: rename lives in Saved while Craft keeps the recipe loaded.
test('a rename made in Saved survives the next save in Craft', async ({ page }) => {
  test.skip(test.info().project.metadata.ui !== 'next', 'new UI only');
  const { ui } = await openApp(page);
  const names = async () => (await saved(page)).map((r) => r.name);

  for (const [name, renamed, saveAgain] of [
    ['Espresso Medium Americano', 'Morning cup', () => ui.updateCustom()],
    ['Pre-Infusion Bloom Espresso (15ml → 10s → 30ml)', 'Slow bloom', () => page.locator('.craft-cycle[data-cycle="bloom"] .craft-save').click()],
  ]) {
    await ui.goTab('saved');
    await ui.editLibraryItem(name);
    await ui.goTab('saved');
    await ui.renameLibraryItem(name, renamed);
    await ui.goTab('custom');
    await saveAgain();
    expect(await names()).toContain(renamed);
    expect(await names()).not.toContain(name);
  }
});

// New UI only: the cleaning card explains the same capsule methods as the bloom card.
test('the cleaning card has the same keeping-the-capsule panel as the bloom card', async ({ page }) => {
  test.skip(test.info().project.metadata.ui !== 'next', 'new UI only');
  const { ui } = await openApp(page);
  await ui.goTab('custom');
  for (const which of ['bloom', 'cleaning']) {
    const panel = page.locator(`.craft-cycle[data-cycle="${which}"] m3e-expansion-panel`);
    await expect(panel).toHaveCount(1);
    await expect(panel).toContainText('Keeping the same capsule');
    await expect(panel.locator('.craft-methods li')).toHaveCount(2);
  }
});
