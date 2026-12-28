import { expect } from '@playwright/test';

// Classic has separate Custom and Bloom tabs; both are cards on Craft here.
const TAB = { brew: 'brew', custom: 'craft', bloom: 'craft', saved: 'saved', machine: 'machine' };

export function shell(page, fake) {
  return {
    async open() {
      await page.goto('/');
      await expect(page.locator('#btnConnect')).toBeVisible();
    },
    async goTab(name) {
      await page.locator(`m3e-nav-item[data-tab="${TAB[name]}"]:visible`).click();
      await expect(page.locator(`#tab-${TAB[name]}`)).toBeVisible();
    },
    async connect() {
      await page.locator('#btnConnect').click();
      await expect(page.locator('#appBar')).toHaveAttribute('data-connection', 'connected');
      // The initial read walks dials 0..5 last: wait for it, so later writes belong to the test.
      await expect.poll(() => fake.writes()).toContainEqual({ c: '3a14', hex: '0005' });
    },
    async expectMachineState(text) {
      await expect(page.locator('#appStatus')).toHaveText(text);
    },
    async expectToast(text) {
      await expect(page.locator('m3e-snackbar').last()).toHaveText(text);
    },
  };
}
