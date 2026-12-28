import { expect } from '@playwright/test';
import { dragAbove } from '../../support/drag.js';

export function saved(page) {
  const item = (name) => page.locator('.library-item', { has: page.getByText(name, { exact: true }) });
  const dialog = page.locator('m3e-dialog[open]');
  const answer = (label, accept) => dialog.locator('m3e-button', { hasText: accept ? label : 'Cancel' }).click();
  const closed = () => expect(page.locator('m3e-dialog')).toHaveCount(0);

  return {
    async libraryCount() {
      return parseInt(await page.locator('.library-count').textContent(), 10);
    },
    async expectLibraryItem(name) {
      await expect(item(name)).toBeVisible();
    },
    async expectLibraryDetails(name, pattern) {
      await expect(item(name).locator('.fav-desc')).toHaveText(pattern);
    },
    async brewLibraryItem(name) {
      await item(name).locator('.fav-brew').click();
    },
    async setLibraryTemp(name, mode) {
      await item(name).locator(`m3e-button-segment[value="${mode}"]`).click();
    },
    async renameLibraryItem(name, newName) {
      await item(name).locator('.recipe-rename').click();
      await expect(dialog.locator('input')).toBeFocused();
      await page.keyboard.type(newName); // replaces the selected old name
      await page.keyboard.press('Enter');
    },
    async deleteLibraryItem(name, { accept = true } = {}) {
      await item(name).locator('.recipe-delete').click();
      await answer('Delete', accept);
      await closed();
    },
    async expectLibraryItemGone(name) {
      await expect(item(name)).toHaveCount(0);
    },
    async restoreCurated({ accept = true } = {}) {
      await page.locator('.library-restore').click();
      await answer('Restore', accept);
      await closed();
    },
    async dragLibraryAbove(name, other) {
      await dragAbove(page, item(name).locator('.drag-handle'), item(other));
    },
    async editLibraryItem(name) {
      await item(name).locator('.fav-edit').click();
    },
    async craftNewRecipe() {
      await page.locator('.library-new').click();
    },
    async expectLibraryEmpty() {
      await expect(page.locator('.library .favorites')).toContainText('No saved recipes');
    },
  };
}
