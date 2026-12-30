import { expect } from '@playwright/test';

export function craft(page) {
  const builder = page.locator('.craft-builder');
  const card = (name) => page.locator(`.craft-cycle[data-cycle="${name}"]`);
  const stage = (kind) => builder.locator(`.craft-stage[data-stage="${kind}"]`);
  const thumb = (kind) => stage(kind).locator('m3e-slider-thumb');
  const segment = (group, value) => group.locator(`m3e-button-segment[value="${value}"]`);
  const cardOf = { cleaning: 'cleaning', bloomEspresso: 'bloom', bloomLungo: 'bloom' };
  const name = builder.getByLabel('Recipe name');

  return {
    // Amounts that have a quick-volume chip.
    async setCustomAmounts(coffeeMl, waterMl) {
      await stage('coffee').locator(`.craft-chip[data-ml="${coffeeMl}"]`).click();
      await stage('water').locator(`.craft-chip[data-ml="${waterMl}"]`).click();
    },
    async saveCustom(text) {
      await name.fill(text);
      await builder.locator('.craft-save').click();
    },
    async updateCustom() {
      await builder.locator('.craft-update').click();
    },
    async expectUpdateOffered(offered) {
      await expect(builder.locator('.craft-update'))[offered ? 'toBeVisible' : 'toBeHidden']();
    },
    async brewCustom() {
      await builder.locator('.craft-brew').click();
    },
    async swapCustomStages() {
      await builder.locator('.craft-swap').click();
    },
    async expectStageOrder(first) {
      await expect(builder.locator('.craft-stage').first()).toHaveAttribute('data-stage', first);
    },
    async loadGreatAmericano() {
      await builder.locator('.craft-americano').click();
    },
    async setCustomTemp(kind, code) {
      await segment(stage(kind).locator('m3e-segmented-button'), code).click();
    },
    async stepCustom(kind, direction) {
      await stage(kind).locator(`.craft-${direction}`).click();
    },
    async pressCustomSlider(kind, key) {
      await thumb(kind).focus();
      await thumb(kind).press(key);
    },
    async quickVolume(kind, ml) {
      await stage(kind).locator(`.craft-chip[data-ml="${ml}"]`).click();
    },
    async expectCustomAmounts(coffeeMl, waterMl) {
      await expect(stage('coffee').locator('output')).toHaveText(`${coffeeMl} ml`);
      await expect(stage('water').locator('output')).toHaveText(`${waterMl} ml`);
    },
    async expectCustomSummary({ total, profile, action }) {
      await expect(builder.locator('.craft-total')).toHaveText(total);
      await expect(builder.locator('.craft-profile')).toHaveText(profile);
      await expect(builder.locator('.craft-brew')).toHaveText(action);
    },
    async expectCustomName(text) {
      await expect(name).toHaveValue(text);
    },

    async applyCycle(template) {
      await card(cardOf[template]).locator(`.craft-template[data-template="${template}"]`).click();
    },
    async expectCycle(which, [phase1Ml, waitSec, phase2Ml]) {
      const outputs = card(which).locator('output');
      await expect(outputs).toHaveText([`${phase1Ml} ml`, `${waitSec} sec`, `${phase2Ml} ml`]);
      await expect(card(which)).toBeInViewport();
    },
    async pressCycleSlider(which, field, key) {
      const thumb = card(which).locator('m3e-slider-thumb').nth(['phase1Ml', 'waitSec', 'phase2Ml'].indexOf(field));
      await thumb.focus();
      await thumb.press(key);
    },
    async setCycleTemp(which, code) {
      await segment(card(which).locator('m3e-segmented-button'), code).click();
    },
    async setCycleWait(which, seconds) {
      await card(which).locator(`.craft-chip[data-sec="${seconds}"]`).click();
    },
    async startTwoStageBloom(which = 'cleaning') {
      await card(which).locator('.craft-macro').click();
    },
    async startWaterPause(which) {
      await card(which).locator('.craft-pause').click();
    },
    async saveCycle(which, text) {
      await card(which).getByLabel('Cycle name').fill(text);
      await card(which).locator('.craft-save').click();
    },
  };
}
