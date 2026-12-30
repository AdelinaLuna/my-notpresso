import { expect } from '@playwright/test';

export function settings(page) {
  const sheet = page.locator('#sheet-settings');
  const logs = page.locator('#sheet-logs');
  const manual = page.locator('#manual');
  const dialog = page.locator('m3e-dialog[alert]');
  const resetButton = () => sheet.getByRole('button', { name: /Factory reset/ });
  return {
    async openSettings() {
      await page.locator('#btnSettings').click();
      await expect(sheet).toHaveJSProperty('open', true);
    },
    async closeSettings() {
      await sheet.getByRole('button', { name: 'Close' }).click();
      await expect(sheet).toHaveJSProperty('open', false);
    },
    async expectAuthKeyField(key) {
      await expect(sheet.locator('#authKey')).toHaveValue(key);
    },
    async saveAuthKey(text) {
      await sheet.locator('#authKey').fill(text);
      await sheet.getByRole('button', { name: 'Save key' }).click();
    },
    async saveRejectedAuthKey(text, message) {
      await this.saveAuthKey(text);
      await expect(dialog).toContainText(message);
      await dialog.getByRole('button', { name: 'OK' }).click();
      await expect(dialog).toHaveCount(0);
    },
    async pairNewKey() {
      await sheet.getByRole('button', { name: 'Generate and pair new key' }).click();
    },
    async pressFactoryReset() {
      await resetButton().click();
    },
    async expectNoFactoryResetDialog() {
      await expect(dialog).toHaveCount(0);
    },
    async bleFactoryReset({ accept }) {
      await this.openSettings();
      await resetButton().click();
      await dialog.getByRole('button', { name: accept ? 'Reset machine' : 'Cancel' }).click();
      await expect(dialog).toHaveCount(0);
    },

    async openLogs() {
      await this.openSettings();
      await sheet.getByRole('button', { name: 'BLE logs', exact: true }).click();
      await expect(logs).toHaveJSProperty('open', true);
    },
    async expectLog(text) {
      await expect(logs.locator('.log')).toContainText(text);
    },
    async copyLogs() {
      await logs.getByRole('button', { name: 'Copy logs' }).click();
    },
    async clearLogs() {
      await logs.getByRole('button', { name: /^Clear \d+ Events$/ }).click();
    },
    async expectClearLogsLabel(text) {
      await expect(logs.getByRole('button', { name: /^Clear \d+ Events$/ })).toHaveText(text);
    },

    async openManual() {
      if (!await sheet.evaluate((el) => el.open)) await this.openSettings(); // closing the manual returns to Settings
      await sheet.getByRole('button', { name: 'User manual' }).click();
      await expect(manual).toHaveJSProperty('open', true);
    },
    async openDescaleManual() {
      await page.locator('m3e-nav-item[data-tab="machine"]:visible').click();
      await page.getByRole('button', { name: /Manual pages 19/ }).click();
      await expect(manual).toHaveJSProperty('open', true);
    },
    async closeManual() {
      await manual.getByRole('button', { name: 'Close' }).click();
      await expect(manual).toHaveCount(0);
    },
    async jumpManual(section) {
      await manual.locator(`[data-jump="${section}"]`).click();
    },
    async searchManual(query) {
      await manual.getByRole('searchbox').fill(query);
    },
    async expectManualSections(sections) {
      await expect.poll(() => manual.locator('[data-manual-sec]:visible')
        .evaluateAll((cards) => cards.map((c) => c.dataset.manualSec))).toEqual(sections);
    },
    async showManualPdf() {
      await manual.getByRole('radio', { name: 'PDF view' }).click();
    },
    async expectManualPdfPage(number) {
      await expect(manual.locator('iframe')).toHaveAttribute('src', `documentation/NespressoExpertEN350G.pdf#page=${number}`);
    },
  };
}
