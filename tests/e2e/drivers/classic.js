// Page driver for the Classic UI (classic.html). Scenarios call these actions, never raw selectors.
// The new UI's driver (drivers/next/) has the same method names.
import { expect } from '@playwright/test';
import { classicSettings } from './classic-settings.js';
import { dragAbove } from '../support/drag.js';

const TAB_PANE = { brew: 'tab-presets', custom: 'tab-custom', bloom: 'tab-bloom', saved: 'tab-saved', machine: 'tab-machine' };

export function classicUi(page, machine) {
  const byId = (id) => page.locator(`#${id}`);
  const dialog = (accept) => page.once('dialog', (d) => (accept ? d.accept() : d.dismiss()));
  const libraryItem = (name) => page.locator('#libraryList .recipe-item', { hasText: name });
  const preset = (key) => page.locator(`.drink-card[data-drink="${key}"]`);
  const favorite = (name) => page.locator('#homeFavoritesList .home-favorite-card', { hasText: name });

  return {
    ...classicSettings(page),

    async open() {
      await page.goto('/classic.html');
      await expect(byId('btnConnect')).toBeVisible();
    },

    async goTab(name) {
      await page.locator(`.nav-tab[data-tab="${TAB_PANE[name]}"]`).click();
      await expect(byId(TAB_PANE[name])).toBeVisible();
    },

    async connect() {
      await byId('btnConnect').click();
      await expect(byId('connDot')).toHaveClass(/connected/);
      // The app reports connected before its initial read finishes. That read walks dials 0..5
      // last, so wait for it: later writes then belong to the test.
      await expect.poll(() => machine.writes()).toContainEqual({ c: '3a14', hex: '0005' });
    },

    async expectMachineState(text) {
      await expect(byId('chipMachineState')).toHaveText(text);
    },

    async expectToast(text) {
      await expect(byId('toast')).toHaveText(text);
    },

    // Brew tab
    async brewPreset(drinkKey) {
      await page.locator(`[data-drink="${drinkKey}"] .btn-preset-quick`).click();
    },
    async expectBrewSheet(title) {
      await expect(byId('brewModalTitle')).toHaveText(title);
      await expect(byId('brewModal')).toBeVisible();
    },
    async expectBrewSheetClosed() {
      await expect(byId('brewModal')).toBeHidden();
    },
    async stopBrew() {
      await byId('btnStopBrew').click();
    },
    async expectSoakVisible() {
      await expect(byId('soakControlBox')).toBeVisible();
    },
    async expectWaitingForSliderClose() {
      await expect(byId('brewModalSub')).toHaveText(/^Slider open/);
    },
    async resumeAfterSoak() {
      await byId('btnResumeAfterSoak').click();
    },
    async expectSoakTimer(text) {
      await expect(byId('soakTimerDisplay')).toHaveText(text);
    },
    async startSoakTimer() {
      await byId('btnTriggerSoakTimer').click();
    },
    async expectPresetCard(key, pattern) {
      await expect(preset(key).locator('.drink-vol')).toHaveText(pattern);
    },
    async expandPreset(key) {
      await preset(key).locator('.drink-name').click();
    },
    async setPresetVolume(key, kind, ml) {
      await preset(key).locator(`.preset-${kind}-slider`).fill(String(ml));
    },
    async setPresetTemp(key, stage, code) {
      const group = stage === 'drink' ? '.preset-temp-btn' : `.preset-${stage}-temp-btn`;
      await preset(key).locator(`${group}[data-temp="${code}"]`).click();
    },
    async swapPresetStages(key) {
      await preset(key).locator('.btn-preset-swap-stages').click();
    },
    async resetPreset(key) {
      await preset(key).locator('.btn-preset-reset').click();
    },
    async expectPresetAction(key, pattern) {
      await expect(preset(key).locator('.btn-preset-brew-tweaked')).toHaveText(pattern);
    },
    async brewPresetTweaked(key) {
      await preset(key).locator('.btn-preset-brew-tweaked').click();
    },
    async brewFavorite(name) {
      await favorite(name).locator('.btn-home-fav-brew').click();
    },
    async setFavoriteTemp(name, mode) {
      await favorite(name).locator(`.recipe-temp-pill[data-temp-mode="${mode}"]`).click();
    },
    async editFavorite(name) {
      await favorite(name).locator('.btn-home-fav-edit').click();
    },
    async manageLibrary() {
      await byId('btnJumpToLibrary').click();
    },
    async dragFavoriteAbove(name, other) {
      await dragAbove(page, favorite(name).locator('.recipe-drag-handle'), favorite(other));
    },
    async expectTab(name) {
      await expect(byId(TAB_PANE[name])).toBeVisible();
    },

    // Custom tab
    async setCustomAmounts(coffeeMl, waterMl) {
      await byId('sliderCoffeeMl').fill(String(coffeeMl));
      await byId('sliderWaterMl').fill(String(waterMl));
    },
    async saveCustom(name) {
      await byId('inputCustomRecipeName').fill(name);
      await byId('btnSaveCustom').click();
    },
    async updateCustom() {
      await byId('btnUpdateCustom').click();
    },
    async expectUpdateOffered(offered) {
      await expect(byId('btnUpdateCustom'))[offered ? 'toBeVisible' : 'toBeHidden']();
    },
    async brewCustom() {
      await byId('btnBrewCustom').click();
    },
    async swapCustomStages() {
      await byId('btnSwapCustomStages').click();
    },
    async expectStageOrder(first) {
      await expect(page.locator('#customStagesList > [data-stage]').first()).toHaveAttribute('data-stage', first);
    },
    async loadGreatAmericano() {
      await byId('btnLoadGreatAmericano').click();
    },
    async setCustomTemp(stage, code) {
      await page.locator(`.temp-btn-${stage}[data-temp="${code}"]`).click();
    },
    async stepCustom(kind, direction) {
      const delta = (kind === 'coffee' ? 1 : 5) * (direction === 'more' ? 1 : -1);
      await page.locator(`.btn-step[data-target="${kind}"][data-delta="${delta}"]`).click();
    },
    async pressCustomSlider(kind, key) {
      await byId(kind === 'coffee' ? 'sliderCoffeeMl' : 'sliderWaterMl').press(key);
    },
    async quickVolume(kind, ml) {
      await page.locator(`#tab-custom .chip-btn[data-${kind}="${ml}"]`).click();
    },
    async expectCustomAmounts(coffeeMl, waterMl) {
      await expect(byId('valCoffeeMl')).toHaveText(`${coffeeMl} ml`);
      await expect(byId('valWaterMl')).toHaveText(`${waterMl} ml`);
    },
    async expectCustomSummary({ total, profile, action }) {
      await expect(byId('valTotalMl')).toHaveText(total);
      await expect(byId('valRatio')).toHaveText(profile);
      await expect(byId('btnBrewCustomLabel')).toHaveText(action);
    },
    async expectCustomName(name) {
      await expect(byId('inputCustomRecipeName')).toHaveValue(name);
    },

    // Bloom tab: one form serves every cycle, so the card argument of the new UI is ignored.
    async applyCycle(template) {
      await byId({ cleaning: 'btnPresetCleaning', bloomEspresso: 'btnPresetBloomEsp', bloomLungo: 'btnPresetBloomLungo' }[template]).click();
    },
    async expectCycle(card, [phase1Ml, waitSec, phase2Ml]) {
      await expect(byId('valBloomPhase1Ml')).toHaveText(`${phase1Ml} ml`);
      await expect(byId('valBloomWaitSec')).toHaveText(`${waitSec} sec`);
      await expect(byId('valBloomPhase2Ml')).toHaveText(`${phase2Ml} ml`);
    },
    async pressCycleSlider(card, field, key) {
      await byId({ phase1Ml: 'sliderBloomPhase1Ml', waitSec: 'sliderBloomWaitSec', phase2Ml: 'sliderBloomPhase2Ml' }[field]).press(key);
    },
    async setCycleTemp(card, code) {
      await page.locator(`.temp-btn-bloom[data-temp="${code}"]`).click();
    },
    async setCycleWait(card, seconds) {
      await page.locator(`.chip-btn[data-bloomwait="${seconds}"]`).click();
    },
    async startTwoStageBloom() {
      await byId('btnStartTwoStageMacro').click();
    },
    async startWaterPause() {
      await byId('btnStartWaterPauseCycle').click();
    },
    async saveCycle(card, name) {
      await byId('inputBloomRecipeName').fill(name);
      await byId('btnSaveBloomRecipe').click();
    },

    // Saved tab
    async libraryCount() {
      return parseInt(await byId('libraryCount').textContent(), 10);
    },
    async expectLibraryItem(name) {
      await expect(libraryItem(name)).toBeVisible();
    },
    async brewLibraryItem(name) {
      await libraryItem(name).locator('.btn-brew-saved').click();
    },
    async setLibraryTemp(name, mode) {
      await libraryItem(name).locator(`.recipe-temp-pill[data-temp-mode="${mode}"]`).click();
    },
    async expectLibraryDetails(name, pattern) {
      await expect(libraryItem(name).locator('.recipe-meta-details')).toHaveText(pattern);
    },
    async renameLibraryItem(name, newName) {
      await libraryItem(name).locator('.btn-inline-rename').click();
      await expect(byId('inputRenameName')).toBeFocused();
      await page.keyboard.type(newName); // replaces the selected old name
      await page.keyboard.press('Enter');
    },
    async deleteLibraryItem(name, { accept = true } = {}) {
      dialog(accept);
      await libraryItem(name).locator('.btn-del-saved').click();
    },
    async expectLibraryItemGone(name) {
      await expect(libraryItem(name)).toHaveCount(0);
    },
    async restoreCurated({ accept = true } = {}) {
      dialog(accept);
      await byId('btnRestoreCurated').click();
    },
    async dragLibraryAbove(name, other) {
      await dragAbove(page, libraryItem(name).locator('.recipe-drag-handle'), libraryItem(other));
    },
    async editLibraryItem(name) {
      await libraryItem(name).locator('.btn-edit-saved').click();
    },
    async craftNewRecipe() {
      await byId('btnLibAddCustom').click();
    },
    async expectLibraryEmpty() {
      await expect(byId('libraryList')).toContainText('No saved recipes');
    },

    // Machine tab: schedule
    async scheduleBrew(drinkValue, delayValue) {
      await byId('selectScheduleDrink').selectOption(drinkValue);
      await byId('selectScheduleDelay').selectOption(delayValue);
      await byId('btnScheduleBrew').click();
    },
    async readSchedule() {
      await byId('btnReadSchedule').click();
    },
    async cancelSchedule() {
      await byId('btnCancelSchedule').click();
    },
    async expectScheduleBadge(text) {
      await expect(byId('badgeScheduleStatus')).toHaveText(text);
    },

    // Machine tab: dial sizes
    async setDialVolume(target, ml) {
      await byId('selectCupTarget').selectOption(String(target));
      await byId('inputCupVolume').fill(String(ml));
      await byId('btnWriteCupSize').click();
    },
    async readDialVolume(target) {
      await byId('selectCupTarget').selectOption(String(target));
      await byId('btnReadCupSize').click();
    },
    async expectDialVolume(ml) {
      await expect(byId('inputCupVolume')).toHaveValue(String(ml));
    },
    async applyAppCalibration(target) {
      await byId('selectCupTarget').selectOption(String(target));
      await byId('btnProfileAppCalibration').click();
    },

    // Machine tab: descaling guide
    async prepareDescale() {
      await byId('btnBlePrepDescale').click();
    },
    async expectDescalePrep(text) {
      await expect(byId('descalePrepStatus')).toHaveText(text);
    },
    async stepDescale(direction) {
      await byId({ prev: 'btnDescalePrevStep', next: 'btnDescaleNextStep', reset: 'btnDescaleResetSteps' }[direction]).click();
    },
    async expectDescaleStep(title) {
      await expect(byId('visStepTitle')).toHaveText(title);
    },

    // Machine tab: stock
    async setStock(count) {
      await byId('inputStockCount').fill(String(count));
      await byId('btnWriteStock').click();
    },
    async disableStock() {
      await byId('btnDisableStock').click();
    },
    async readStock() {
      await byId('btnReadStock').click();
    },
    async expectStockCounter(text) {
      await expect(byId('valStockCounter')).toHaveText(text);
    },
    async setStockThreshold(count) {
      await byId('inputStockThreshold').fill(String(count));
      await byId('btnWriteStockThreshold').click();
    },
    async expectStockThreshold(text) {
      await expect(byId('valStockThreshold')).toHaveText(text);
    },

    // Machine tab: settings
    async setStandbyDelay(seconds) {
      await byId('selectStandbyDelay').selectOption(String(seconds));
      await byId('btnWriteStandby').click();
    },
    async pickWaterHardness(level) {
      await byId('selectWaterHardness').selectOption(String(level));
    },
    async setWaterHardness(level) {
      await byId('selectWaterHardness').selectOption(String(level));
      await byId('btnWriteHardness').click();
    },
    async readUserSettings() {
      await byId('btnReadUserSettings').click();
    },
    async expectSettingsSelects(standbySeconds, hardnessLevel) {
      await expect(byId('selectStandbyDelay')).toHaveValue(String(standbySeconds));
      await expect(byId('selectWaterHardness')).toHaveValue(String(hardnessLevel));
    },

    // Machine tab: diagnostics, fault history, rinse and the LED banner
    async expectDiagnostics(expected) {
      const ids = { serial: 'valSerial', firmware: 'valFirmware', slider: 'chipSliderState', pairing: 'chipPairingState', descale: 'valDescaleStatus' };
      for (const [name, text] of Object.entries(expected)) await expect(byId(ids[name])).toHaveText(text);
    },
    async readFaultSlot(slot) {
      await byId('selectErrorSlot').selectOption(String(slot));
      await byId('btnReadErrorSlot').click();
    },
    async expectFaultRecord(text) {
      await expect(byId('valFaultRecord')).toHaveText(text);
    },
    async startRinse() {
      await byId('btnStartSystemRinse').click();
    },
    async expectRinseBadge(text) {
      await expect(byId('badgeRinseStatus')).toHaveText(text);
    },
    async expectLedBanner(title, desc) {
      await expect(byId('ledBannerTitle')).toBeVisible();
      await expect(byId('ledBannerTitle')).toHaveText(title);
      if (desc) await expect(byId('ledBannerDesc')).toHaveText(desc);
    },
    async openDescaleGuide() {
      await byId('btnJumpToDescale').click();
      await expect(byId('cardDescalingGuide').locator('h2')).toBeInViewport();
    },

    // Post-emptying lockout banner
    async expectLockoutCountdown(pattern) {
      await expect(byId('emptyingLockoutBanner')).toBeVisible();
      await expect(byId('emptyingLockoutCountdown')).toHaveText(pattern);
    },
    async expectLockoutAnnounce(text) {
      await expect(byId('emptyingLockoutAnnounce')).toHaveText(text);
    },
    async expectLockoutAnnounceEmpty() {
      await expect(byId('emptyingLockoutAnnounce')).toHaveText('');
    },
    async expectLockoutBannerHidden() {
      await expect(byId('emptyingLockoutBanner')).toBeHidden();
    },
  };
}
