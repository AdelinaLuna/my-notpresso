import { expect } from '@playwright/test';
import { dragAbove } from '../../support/drag.js';

// Classic has separate Custom tab; it is a card on Craft here.
const TAB = { custom: 'craft', saved: 'saved' };

export function brew(page) {
  const sheet = page.locator('#sheet-brew');
  const preset = (key) => page.locator(`.preset[data-drink="${key}"]`);
  const favorite = (name) => page.locator('.favorite', { has: page.getByText(name, { exact: true }) });
  const segment = (group, value) => group.locator(`m3e-button-segment[value="${value}"]`);

  return {
    async brewPreset(key) {
      await preset(key).locator('.preset-quick').click();
    },
    async expectBrewSheet(title) {
      await expect(sheet.locator('.sheet-header h2')).toHaveText(title);
      await expect(sheet).toHaveJSProperty('open', true);
    },
    async expectBrewSheetClosed() {
      await expect(sheet).toHaveJSProperty('open', false);
    },
    async stopBrew() {
      await sheet.locator('.brew-stop').click();
    },
    async expectSoakVisible() {
      await expect(sheet.locator('.brew-soak')).toBeVisible();
    },
    async expectWaitingForSliderClose() {
      await expect(sheet.locator('.brew-detail')).toHaveText(/^Slider open/);
    },
    async resumeAfterSoak() {
      await sheet.locator('.soak-resume').click();
    },
    async startSoakTimer() {
      await sheet.locator('.soak-start').click();
    },
    async expectSoakTimer(text) {
      await expect(sheet.locator('.soak-timer')).toHaveText(text);
    },
    async expectPresetCard(key, pattern) {
      await expect(preset(key).locator('.preset-sub')).toHaveText(pattern);
    },
    async expandPreset(key) {
      await preset(key).locator('.preset-toggle').click();
    },
    // Keyboard, as a real user of the slider would: Home, then 5 ml steps.
    async setPresetVolume(key, kind, ml) {
      const thumb = preset(key).locator(`m3e-slider[data-kind="${kind}"] m3e-slider-thumb`);
      await thumb.focus();
      await thumb.press('Home');
      for (let at = kind === 'coffee' ? 15 : 25; at < ml; at += 5) await thumb.press('ArrowRight');
    },
    async setPresetTemp(key, stage, code) {
      await segment(preset(key).locator(`m3e-segmented-button[data-stage="${stage}"]`), code).click();
    },
    async swapPresetStages(key) {
      await preset(key).locator('.preset-swap').click();
    },
    async resetPreset(key) {
      await preset(key).locator('.preset-reset').click();
    },
    async expectPresetAction(key, pattern) {
      await expect(preset(key).locator('.preset-summary')).toHaveText(pattern);
    },
    async brewPresetTweaked(key) {
      await preset(key).locator('.preset-brew').click();
    },
    async brewFavorite(name) {
      await favorite(name).locator('.fav-brew').click();
    },
    async setFavoriteTemp(name, mode) {
      await segment(favorite(name), mode).click();
    },
    async editFavorite(name) {
      await favorite(name).locator('.fav-edit').click();
    },
    async manageLibrary() {
      await page.locator('.fav-manage').click();
    },
    async dragFavoriteAbove(name, other) {
      await dragAbove(page, favorite(name).locator('.drag-handle'), favorite(other));
    },
    async expectTab(name) {
      await expect(page.locator(`#tab-${TAB[name]}`)).toBeVisible();
    },
  };
}
