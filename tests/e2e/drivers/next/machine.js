import { expect } from '@playwright/test';

export function machine(page) {
  const view = page.locator('[data-view="machine"]');
  const banner = page.locator('#ledBanner');
  const lockout = page.locator('#lockout');
  const button = (name) => view.getByRole('button', { name, exact: true });
  const text = (selector, expected) => expect(view.locator(selector)).toHaveText(expected);

  async function pick(id, value) {
    await view.locator(`#${id}`).click();
    await page.locator(`m3e-option[value="${value}"]:visible`).click(); // the open menu is outside the select
  }

  return {
    // Classic has the timer on its first tab; it lives on Machine here.
    async scheduleBrew(drink, delay) {
      await page.locator('m3e-nav-item[data-tab="machine"]:visible').click();
      await pick('scheduleDrink', drink);
      await pick('scheduleDelay', delay);
      await button('Set timer').click();
    },
    async readSchedule() {
      await button('Read timer').click();
    },
    async cancelSchedule() {
      await button('Cancel timer').click();
    },
    async expectScheduleBadge(expected) {
      await text('.schedule-badge', expected);
    },

    async setStock(count) {
      await view.locator('#stockCount').fill(String(count));
      await button('Save stock').click();
    },
    async disableStock() {
      await button('Turn off tracking').click();
    },
    async readStock() {
      await button('Read stock').click();
    },
    async expectStockCounter(expected) {
      await text('.stock-counter', expected);
    },
    async setStockThreshold(count) {
      await view.locator('#stockThreshold').fill(String(count));
      await button('Save alert').click();
    },
    async expectStockThreshold(expected) {
      await text('.threshold-value', expected);
    },

    async setStandbyDelay(seconds) {
      await pick('standbyDelay', seconds);
      await button('Set auto-off').click();
    },
    async pickWaterHardness(level) {
      await pick('waterHardness', level);
    },
    async setWaterHardness(level) {
      await pick('waterHardness', level);
      await button('Set hardness').click();
    },
    async readUserSettings() {
      await button('Read settings').click();
    },
    async expectSettingsSelects(standbySeconds, hardnessLevel) {
      await expect(view.locator('#standbyDelay')).toHaveJSProperty('value', String(standbySeconds));
      await expect(view.locator('#waterHardness')).toHaveJSProperty('value', String(hardnessLevel));
    },

    async expectDiagnostics(expected) {
      for (const [name, value] of Object.entries(expected)) await text(`[data-field="${name}"]`, value);
    },
    async readFaultSlot(slot) {
      await pick('faultSlot', slot);
      await button('Read fault slot').click();
    },
    async expectFaultRecord(expected) {
      await text('.fault-record', expected);
    },
    async startRinse() {
      await button('Start rinse').click();
    },
    async expectRinseBadge(expected) {
      await text('.rinse-badge', expected);
    },

    async expectLedBanner(title, desc) {
      await expect(banner).toBeVisible();
      await expect(banner.locator('.led-title')).toHaveText(title);
      if (desc) await expect(banner.locator('.led-desc')).toHaveText(desc);
    },
    async openDescaleGuide() {
      await banner.getByRole('button', { name: 'Descale guide' }).click();
      await expect(page.getByRole('heading', { name: 'Descaling guide' })).toBeInViewport();
    },

    async expectLockoutCountdown(pattern) {
      await expect(lockout).toBeVisible();
      await expect(lockout).toBeInViewport();
      await expect(lockout.locator('.lockout-time')).toHaveText(pattern);
    },
    async expectLockoutAnnounce(expected) {
      await expect(page.locator('#lockoutAnnounce')).toHaveText(expected);
    },
    async expectLockoutAnnounceEmpty() {
      await expect(page.locator('#lockoutAnnounce')).toHaveText('');
    },
    async expectLockoutBannerHidden() {
      await expect(lockout).toBeHidden();
    },
  };
}
