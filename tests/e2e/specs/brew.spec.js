import { test, expect } from '@playwright/test';
import { openApp } from '../support/app.js';
import { b } from '../support/protocol.js';

const CMD = '3a42';
const cmd = (spaced) => ({ c: CMD, hex: b(spaced) });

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
