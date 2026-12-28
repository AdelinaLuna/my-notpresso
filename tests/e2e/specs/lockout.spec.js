import { test, expect } from '@playwright/test';
import { openApp } from '../support/app.js';

const START = '10 minutes after emptying';

test('steam-out then standby starts the countdown, and reload restores it', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-28T09:00:00') });
  const { ui, machine } = await openApp(page);
  await ui.connect();

  await machine.pushStatus({ state: 7 }); // Steaming Out
  await machine.pushStatus({ state: 9 }); // Standby: emptying finished
  await ui.expectLockoutCountdown(/^(09:5\d|10:00)$/);
  await ui.expectLockoutAnnounce(`Machine blocked for 10 minutes after emptying. Brewing unavailable until the timer ends.`);

  await page.clock.fastForward('03:00');
  await ui.expectLockoutCountdown(/^0[67]:\d\d$/);

  await page.reload();
  await ui.expectLockoutCountdown(/^0[67]:\d\d$/);
  await ui.expectLockoutAnnounce(/^Machine blocked for [78] minutes after emptying/);
});

test('countdown expires after 10 minutes and clears the banner', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-28T09:00:00') });
  const { ui, machine } = await openApp(page);
  await ui.connect();

  await machine.pushStatus({ state: 7 });
  await machine.pushStatus({ state: 9 });
  await ui.expectLockoutCountdown(/^(09:5\d|10:00)$/);

  await page.clock.fastForward('10:01');
  await ui.expectLockoutBannerHidden();
  await ui.expectLockoutAnnounce('Emptying lockout ended. Brewing available again.');

  await page.reload();
  await ui.expectLockoutBannerHidden();
});

test('standby without steam-out first does not start the lockout', async ({ page }) => {
  const { ui, machine } = await openApp(page);
  await ui.connect();

  await machine.pushStatus({ state: 9 });
  await ui.expectLockoutBannerHidden();
  await expect(page.locator('#emptyingLockoutAnnounce')).toHaveText('');
});
