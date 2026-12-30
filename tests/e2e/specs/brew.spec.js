import { test, expect } from '@playwright/test';
import { openApp } from '../support/app.js';
import { cmd } from '../support/protocol.js';

test('espresso preset writes the programmed brew and closes the sheet on Ready', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await machine.clearWrites();

  await ui.brewPreset('espresso');
  await expect.poll(() => machine.writes()).toEqual([cmd('03 05 07 04 00 00 00 00 00 01')]);
  await ui.expectBrewSheet('Brewing Espresso');

  await machine.pushStatus({ state: 4 });
  await ui.expectMachineState('Brewing');
  await machine.pushStatus({ state: 2 });
  await ui.expectBrewSheetClosed();
});

test('machine rejection shows its reason and closes the sheet', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await machine.clearWrites();

  await ui.brewPreset('espresso');
  await ui.expectBrewSheet('Brewing Espresso');
  await machine.pushCommandResponse(0x24, 0x08);

  await ui.expectToast('Capsule slider is OPEN — please close the slider!');
  await ui.expectBrewSheetClosed();
});

test('stop during a brew sends the abort command', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await ui.brewPreset('lungo');
  await ui.expectBrewSheet('Brewing Lungo');
  await machine.clearWrites();

  await ui.stopBrew();
  await expect.poll(() => machine.writes()).toEqual([cmd('03 06 01 02')]);
  await ui.expectToast('Action cancelled.');
});

test('great americano sends water first, then coffee after Ready', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await machine.clearWrites();

  await ui.brewPreset('great-americano');
  await expect.poll(() => machine.writes()).toEqual([
    cmd('01 10 08 00 00 02 00 a0 00 00 00'), // 160 ml water at Warm (1)
    cmd('03 05 07 04 00 00 00 00 01 07'),
  ]);

  await machine.pushStatus({ state: 4 });
  await machine.pushStatus({ state: 2 });
  await expect.poll(() => machine.writes()).toEqual([
    cmd('01 10 08 00 00 02 00 a0 00 00 00'),
    cmd('03 05 07 04 00 00 00 00 01 07'),
    cmd('01 10 08 00 00 01 00 28 00 00 00'), // 40 ml coffee at Max (2)
    cmd('03 05 07 04 00 00 00 00 02 07'),
  ]);
});

test('great americano pauses at 0x24 0x12 and resumes after a slider open-close cycle', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await machine.clearWrites();
  await ui.brewPreset('great-americano');
  await machine.pushStatus({ state: 4 });
  await machine.pushStatus({ state: 2 });
  await expect.poll(async () => (await machine.writes()).length).toBe(4);

  // Machine refuses stage 2 until the slider is cycled.
  await machine.pushCommandResponse(0x24, 0x12);
  await ui.expectBrewSheet('Open & Close Slider for Stage 2');
  await ui.expectToast('Open & close slider to start Stage 2!');
  await machine.pushSlider(true);
  await ui.expectWaitingForSliderClose();
  expect(await machine.writes()).toHaveLength(4); // no new stage-2 bytes while the slider is open
  await machine.pushSlider(false);

  const stage2 = [cmd('01 10 08 00 00 01 00 28 00 00 00'), cmd('03 05 07 04 00 00 00 00 02 07')];
  await expect.poll(() => machine.writes()).toEqual([
    cmd('01 10 08 00 00 02 00 a0 00 00 00'),
    cmd('03 05 07 04 00 00 00 00 01 07'),
    ...stage2,
    ...stage2,
  ]);
});

test('two-stage bloom waits for the soak, then Resume sends the flush', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await machine.clearWrites();
  await ui.goTab('bloom');
  await machine.clearWrites();

  await ui.startTwoStageBloom();
  await expect.poll(() => machine.writes()).toEqual([
    cmd('01 10 08 00 00 01 00 28 00 00 00'), // 40 ml bloom at Max (2)
    cmd('03 05 07 04 00 00 00 00 02 07'),
  ]);

  await machine.pushStatus({ state: 4 });
  await machine.pushStatus({ state: 2 });
  await ui.expectSoakVisible();
  await ui.resumeAfterSoak();

  await expect.poll(() => machine.writes()).toEqual([
    cmd('01 10 08 00 00 01 00 28 00 00 00'),
    cmd('03 05 07 04 00 00 00 00 02 07'),
    cmd('01 10 08 00 00 01 00 82 00 00 00'), // 130 ml flush at Max (2)
    cmd('03 05 07 04 00 00 00 00 02 07'),
  ]);
});

test('a preset with its own volume and temperature brews a custom recipe', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await machine.clearWrites();

  await ui.expandPreset('espresso');
  await ui.setPresetVolume('espresso', 'coffee', 55);
  await ui.setPresetTemp('espresso', 'drink', 2);
  await ui.expectPresetAction('espresso', /55ml.*90°C/);
  await ui.brewPresetTweaked('espresso');
  await expect.poll(() => machine.writes()).toEqual([
    cmd('01 10 08 00 00 01 00 37 00 00 00'),
    cmd('03 05 07 04 00 00 00 00 02 07'),
  ]);
});

test('a collapsed preset shows the edit made on it and brews that', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await machine.clearWrites();

  await ui.expandPreset('espresso');
  await ui.setPresetVolume('espresso', 'coffee', 55);
  await ui.expandPreset('espresso'); // the same tap closes it
  await ui.expectPresetCard('espresso', /55 ml/);
  await ui.brewPreset('espresso');
  await expect.poll(() => machine.writes()).toEqual([
    cmd('01 10 08 00 00 01 00 37 00 00 00'),
    cmd('03 05 07 04 00 00 00 00 00 07'),
  ]);
});

test('reset returns an expanded preset to its factory button', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await machine.clearWrites();

  await ui.expandPreset('lungo');
  await ui.setPresetTemp('lungo', 'drink', 1);
  await ui.resetPreset('lungo');
  await ui.brewPreset('lungo'); // the card is still open, so this is the tweaked path
  await expect.poll(() => machine.writes()).toEqual([cmd('03 05 07 04 00 00 00 00 00 02')]);
});

test('swapping americano stages pours water first', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await machine.clearWrites();

  await ui.expandPreset('americano');
  await ui.swapPresetStages('americano');
  await ui.brewPresetTweaked('americano');
  await expect.poll(() => machine.writes()).toEqual([
    cmd('01 10 08 00 00 02 00 7d 01 00 19'),
    cmd('03 05 07 04 00 00 00 00 00 07'),
  ]);
});

test('a favorite brews at the temperature picked on its card', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await machine.clearWrites();

  await ui.setFavoriteTemp('Espresso Medium Americano', 2);
  await ui.brewFavorite('Espresso Medium Americano');
  await expect.poll(() => machine.writes()).toEqual([
    cmd('01 10 08 00 00 01 00 28 02 00 78'),
    cmd('03 05 07 04 00 00 00 00 02 07'),
  ]);
});

test('a bloom favorite pauses when the tank runs empty and Resume flushes the rest', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await machine.clearWrites();

  await ui.brewFavorite('Pre-Infusion Bloom Espresso (15ml → 10s → 30ml)');
  const phase1 = [cmd('01 10 08 00 00 01 00 1e 00 00 00'), cmd('03 05 07 04 00 00 00 00 02 07')];
  await expect.poll(() => machine.writes()).toEqual(phase1);
  await ui.expectSoakVisible();

  await machine.pushStatus({ state: 4, tankEmpty: true });
  await ui.expectBrewSheet('Soaking / Blooming Capsule (10s)');
  await ui.resumeAfterSoak();
  await expect.poll(() => machine.writes()).toEqual([
    ...phase1,
    cmd('01 10 08 00 00 01 00 0f 00 00 00'),
    cmd('03 05 07 04 00 00 00 00 02 07'),
  ]);
});

test('Tank Lifted starts the soak countdown by hand', async ({ page }) => {
  const { ui } = await openApp(page);
  await ui.connect();
  await ui.brewFavorite('Pre-Infusion Bloom Espresso (15ml → 10s → 30ml)');
  await ui.startSoakTimer();
  await ui.expectBrewSheet('Soaking / Blooming Capsule (10s)');
  await ui.expectSoakTimer(/^00:0\d$/); // counting down from 00:10
});

test('a brew started on the machine shows the sheet until Ready', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await machine.pushStatus({ state: 4 });
  await ui.expectBrewSheet('Extraction in Progress');
  await machine.pushStatus({ state: 2 });
  await ui.expectBrewSheetClosed();
});

test('favorites reorder by dragging the handle, and the order is saved', async ({ page }) => {
  const { ui } = await openApp(page);
  await ui.dragFavoriteAbove('Water Lazy Hot Pots', 'Water Lungo Extra Hot');
  const names = () => page.evaluate(() => JSON.parse(localStorage.getItem('notpresso_saved_recipes_v3')).slice(0, 2).map((r) => r.name));
  await expect.poll(names).toEqual(['Water Lazy Hot Pots', 'Water Lungo Extra Hot']);
  await ui.expectToast('Moved "Water Lazy Hot Pots"');
});

test('a favorite opens in Craft, and Manage goes to the library', async ({ page }) => {
  const { ui } = await openApp(page);
  await ui.editFavorite('Espresso Medium Americano');
  await ui.expectTab('custom');
  await ui.goTab('brew');
  await ui.manageLibrary();
  await ui.expectTab('saved');
});

// New UI only: the Classic overlay has no Back handling to compare with.
test('the brew sheet stays through Escape, Back and an outside tap, and Stop stays on screen', async ({ page }) => {
  test.skip(test.info().project.metadata.ui !== 'next', 'new UI only');
  const { ui } = await openApp(page);
  await ui.connect();
  await ui.brewFavorite('Pre-Infusion Bloom Espresso (15ml → 10s → 30ml)');
  await ui.expectSoakVisible();

  await page.keyboard.press('Escape');
  await page.goBack();
  await page.mouse.click(5, 5);
  await page.waitForTimeout(500); // give a wrongly dismissed sheet time to close
  await expect(page.locator('#sheet-brew')).toHaveJSProperty('open', true); // its title keeps counting
  expect(new URL(page.url()).pathname).toBe('/');
  await expect(page.locator('#sheet-brew .brew-stop')).toBeInViewport();

  await ui.stopBrew();
  await ui.expectBrewSheetClosed();
  await page.goBack(); // no history entry left behind
  expect(page.url()).toBe('about:blank');
});

test('favorites reorder from the keyboard too', async ({ page }) => {
  test.skip(test.info().project.metadata.ui !== 'next', 'new UI only');
  await openApp(page);
  const handle = page.locator('.favorite .drag-handle').first();
  await handle.focus();
  await handle.press('ArrowDown');
  const second = () => page.evaluate(() => JSON.parse(localStorage.getItem('notpresso_saved_recipes_v3'))[1].name);
  await expect.poll(second).toBe('Water Lungo Extra Hot');
  await expect(page.locator('.favorite').nth(1).locator('.drag-handle')).toBeFocused();
});

const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test('the favorites heading has room above it', async ({ page }) => {
  test.skip(test.info().project.metadata.ui !== 'next', 'new UI only');
  await openApp(page);
  const card = await page.locator('.preset').last().boundingBox();
  const head = await page.locator('.favorites-section .section-head').boundingBox();
  expect(head.y - (card.y + card.height)).toBeGreaterThanOrEqual(8);
});

test('the soak sheet shows faults, and its buttons stay clear of the snackbar', async ({ page }) => {
  test.skip(test.info().project.metadata.ui !== 'next', 'new UI only');
  const { ui, machine } = await openApp(page);
  await ui.connect();
  await ui.brewFavorite('Pre-Infusion Bloom Espresso (15ml → 10s → 30ml)');
  await ui.expectSoakVisible();
  const fault = page.locator('#sheet-brew .brew-fault');
  await expect(fault).toBeHidden();

  await machine.pushStatus({ state: 4, tankEmpty: true, binFull: true });
  await ui.expectToast('Water pause detected! Starting soak timer.');
  await expect(fault).toHaveText('Brewing (Water Empty, Bin Full)');
  await expect(fault).toBeInViewport({ ratio: 1 });
  await page.waitForTimeout(500); // sheet and snackbar finish moving
  const snackbar = await page.locator('m3e-snackbar').last().boundingBox();
  for (const selector of ['.brew-stop', '.soak-start', '.soak-resume']) {
    const button = page.locator(`#sheet-brew ${selector}`);
    await expect(button, selector).toBeInViewport({ ratio: 1 });
    expect(overlaps(snackbar, await button.boundingBox()), `${selector} under the snackbar`).toBe(false);
  }

  await machine.pushStatus({ state: 4 });
  await expect(fault).toBeHidden();
});

// New UI only: the temperature picks name Warm, Hot and Max with the degrees, down to a 360px screen.
test('temperature picks name Warm, Hot and Max with the degrees and never cut them off', async ({ page }) => {
  test.skip(test.info().project.metadata.ui !== 'next', 'new UI only');
  const { ui } = await openApp(page);
  const clipped = (segment) => segment.evaluate((el) => {
    const label = el.shadowRoot.querySelector('.label');
    const words = el.querySelector('.temp-words');
    const wordsCut = !!words && words.getBoundingClientRect().width > label.getBoundingClientRect().width + 0.01;
    return wordsCut || label.scrollWidth > label.clientWidth;
  });
  const coffee = page.locator('.craft-stage[data-stage="coffee"] m3e-button-segment');
  const espresso = page.locator('.preset[data-drink="espresso"] m3e-button-segment');
  const words = ['Warm ~80°C', 'Hot ~85°C', 'Max ~90°C'];
  const expectWords = async (segments) => {
    for (let i = 0; i < 3; i++) {
      await expect(segments.nth(i)).toHaveText(words[i], { useInnerText: true });
      expect(await clipped(segments.nth(i))).toBe(false);
    }
  };
  await page.locator('.preset[data-drink="espresso"] .preset-toggle').click();

  for (const width of [360, 412]) {
    await page.setViewportSize({ width, height: 800 });
    await ui.goTab('brew');
    await expectWords(espresso);
    await ui.goTab('custom');
    await expectWords(coffee);
  }

  // Saved recipe cards use the same picks in a narrower column: words at 412px, degrees only at 360px, never cut off.
  await ui.goTab('brew');
  const cards = page.locator('#tab-brew .fav-actions m3e-segmented-button');
  for (const [width, first] of [[412, words[0]], [360, '80°C']]) {
    await page.setViewportSize({ width, height: 800 });
    for (const group of await cards.all()) {
      await expect(group.locator('m3e-button-segment').first()).toHaveText(first, { useInnerText: true });
      await expect(group).toHaveAttribute('hide-selection-indicator', '');
      for (const segment of await group.locator('m3e-button-segment').all()) expect(await clipped(segment)).toBe(false);
      // The picks stay inside the column the card's text sits in.
      expect(await group.evaluate((el) => el.scrollWidth - el.parentElement.clientWidth)).toBeLessThanOrEqual(0);
    }
  }

  // Too narrow for the words: degrees only, names keep them. Back at a wider size the words return.
  await ui.goTab('brew');
  await page.setViewportSize({ width: 280, height: 800 });
  await expect(espresso.nth(0)).toHaveText('80°C', { useInnerText: true });
  await expect(espresso.nth(0)).toHaveAttribute('aria-label', words[0]);
  await page.setViewportSize({ width: 412, height: 800 });
  await expectWords(espresso);

  // It is the measured text that decides, not the screen width: a large font at 412px drops the words too.
  await page.addStyleTag({ content: 'm3e-segmented-button { --m3e-segmented-button-font-size: 1.5rem; --m3e-segmented-button-height: 3.5rem; }' });
  await expect(espresso.nth(0)).toHaveText('80°C', { useInnerText: true });
});

// New UI only: drink icons on show the phase cup and the steam on the brew sheet; reduced motion stops the steam.
test('the brew sheet shows its phase cup and steam only while drink icons are on', async ({ page }) => {
  test.skip(test.info().project.metadata.ui !== 'next', 'new UI only');
  const { ui, machine } = await openApp(page);
  await ui.connect();
  const art = page.locator('#sheet-brew .brew-art');
  const steam = page.locator('#sheet-brew .steam');

  await machine.clearWrites();
  await ui.brewPreset('espresso');
  await ui.expectBrewSheet('Brewing Espresso');
  await expect(art).toBeHidden();
  await machine.pushStatus({ state: 2 });
  await ui.expectBrewSheetClosed();

  await ui.openSettings();
  await page.locator('#sheet-settings .setting-switch', { hasText: 'Drink icons' }).locator('m3e-switch').click();
  await ui.closeSettings();
  await ui.brewPreset('espresso');
  await expect(art).toBeVisible();
  await expect(art).toHaveAttribute('aria-hidden', 'true');
  await expect(art.locator('.cup-graphic')).toHaveText('☕');
  await expect(steam).toHaveCount(3);
  await expect(page.locator('#sheet-brew .steam-wrap')).toBeVisible();
  await machine.pushStatus({ state: 4 });
  await machine.pushStatus({ state: 2 });
  await ui.expectBrewSheetClosed();

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await ui.brewPreset('espresso');
  await expect(art).toBeVisible();
  await expect(page.locator('#sheet-brew .steam-wrap')).toBeHidden();
});
