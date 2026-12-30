// Classic driver: settings sheet, logs drawer and manual modal. Spread into classicUi().
import { expect } from '@playwright/test';

export function classicSettings(page) {
  const byId = (id) => page.locator(`#${id}`);
  return {
    async openSettings() {
      await byId('btnSettings').click();
      await expect(byId('settingsModal')).toBeVisible();
    },
    async closeSettings() {
      await byId('btnCloseSettings').click();
    },
    async expectAuthKeyField(key) {
      await expect(byId('inputAuthKey')).toHaveValue(key);
    },
    async saveAuthKey(text) {
      await byId('inputAuthKey').fill(text);
      await byId('btnSaveAuthKey').click();
    },
    async saveRejectedAuthKey(text, message) {
      const alerted = new Promise((resolve) => page.once('dialog', (d) => { resolve(d.message()); d.accept(); }));
      await this.saveAuthKey(text);
      expect(await alerted).toMatch(message);
    },
    async pairNewKey() {
      await byId('btnPairNewDevice').click();
    },
    async pressFactoryReset() {
      this.sawDialog = false;
      page.once('dialog', (d) => { this.sawDialog = true; d.dismiss(); });
      await byId('btnBleFactoryReset').click();
    },
    async expectNoFactoryResetDialog() {
      expect(this.sawDialog).toBe(false);
    },
    async bleFactoryReset({ accept }) {
      await this.openSettings();
      page.once('dialog', (d) => (accept ? d.accept() : d.dismiss()));
      await byId('btnBleFactoryReset').click();
    },

    async openLogs() {
      await byId('btnLogs').click();
    },
    async expectLog(text) {
      await expect(byId('logConsole')).toContainText(text);
    },
    async copyLogs() {
      await byId('btnCopyLogs').click();
    },
    async clearLogs() {
      await byId('btnClearLogs').click();
    },
    async expectClearLogsLabel(text) {
      await expect(byId('btnClearLogs')).toHaveText(text);
    },

    async openManual() {
      await byId('btnManual').click();
      await expect(byId('manualModal')).toBeVisible();
    },
    async openDescaleManual() {
      await page.locator('.nav-tab[data-tab="tab-machine"]').click();
      await byId('btnOpenManualDescale').click();
      await expect(byId('manualModal')).toBeVisible();
    },
    async closeManual() {
      await byId('btnCloseManual').click();
      await expect(byId('manualModal')).toBeHidden();
    },
    async jumpManual(section) {
      await page.locator(`.manual-jump-chip[data-sec="${section}"]`).click();
    },
    async searchManual(query) {
      await byId('inputManualSearch').fill(query);
    },
    async expectManualSections(sections) {
      await expect.poll(() => page.locator('[data-manual-sec]:visible')
        .evaluateAll((cards) => cards.map((c) => c.dataset.manualSec))).toEqual(sections);
    },
    async showManualPdf() {
      await byId('btnManualModePdf').click();
    },
    async expectManualPdfPage(number) {
      await expect(byId('manualPdfFrame')).toHaveAttribute('src', `documentation/NespressoExpertEN350G.pdf#page=${number}`);
    },
  };
}
