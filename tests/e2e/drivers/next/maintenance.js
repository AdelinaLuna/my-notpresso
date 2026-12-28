import { expect } from '@playwright/test';

export function maintenance(page) {
  const view = page.locator('[data-view="maintenance"]');
  const thumb = view.locator('m3e-slider-thumb');
  const button = (name) => view.getByRole('button', { name, exact: true });

  async function selectTarget(target) {
    await view.locator('m3e-select').click();
    await page.locator(`m3e-option[value="${target}"]:visible`).click();
  }

  return {
    async setDialVolume(target, ml) {
      await selectTarget(target);
      const current = Number(await thumb.getAttribute('aria-valuenow'));
      await thumb.focus();
      for (let i = 0; i < Math.abs(ml - current); i += 1) await page.keyboard.press(ml > current ? 'ArrowRight' : 'ArrowLeft');
      await button('Save to dial').click();
    },
    async readDialVolume(target) {
      await selectTarget(target);
      await button('Read from machine').click();
    },
    async expectDialVolume(ml) {
      await expect(thumb).toHaveAttribute('aria-valuenow', String(ml));
    },
    async applyAppCalibration(target) {
      await selectTarget(target);
      await view.getByRole('button', { name: /^App calibration/ }).click();
    },

    async prepareDescale() {
      await button('Prepare machine').click();
    },
    async expectDescalePrep(text) {
      await expect(view.locator('.descale-prep')).toHaveText(text);
    },
    async stepDescale(direction) {
      await button({ prev: 'Previous step', next: 'Next step', reset: 'Reset steps' }[direction]).click();
    },
    async expectDescaleStep(title) {
      await expect(view.locator('.descale-title')).toHaveText(title);
    },
  };
}
