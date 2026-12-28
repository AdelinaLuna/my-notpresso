import { test, expect } from '@playwright/test';

// Feature [#34]: vendored @m3e/web test page (m3e-test.html).
const PAGE = '/m3e-test.html';
const TAGS = ['m3e-theme', 'm3e-nav-bar', 'm3e-button-group', 'm3e-button', 'm3e-dialog', 'm3e-bottom-sheet', 'm3e-slider'];

function collectErrors(page) {
  const errors = [];
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.on('pageerror', (err) => errors.push(String(err)));
  return errors;
}

async function expectAllDefined(page) {
  await page.waitForFunction((tags) => tags.every((t) => customElements.get(t)), TAGS, { timeout: 10000 });
}

test('every @m3e/web component renders with no console errors', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto(PAGE);
  await expectAllDefined(page);
  await expect(page.locator('m3e-nav-bar')).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: 'Colour scheme' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Brew size' })).toBeVisible();
  await expect(page.getByRole('slider', { name: 'Volume in millilitres' })).toBeVisible();
  await expect(page.locator('m3e-button').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('theme seeds from #C88D4B and switches auto, light and dark', async ({ page }) => {
  await page.goto(PAGE);
  const theme = page.locator('m3e-theme').first();
  await expect(theme).toHaveAttribute('color', '#C88D4B');
  await expect(theme).toHaveAttribute('scheme', 'auto');
  for (const scheme of ['light', 'dark', 'auto']) {
    await page.locator(`[data-scheme="${scheme}"]`).click();
    await expect(theme).toHaveAttribute('scheme', scheme);
  }
});

test('dialog and bottom sheet open from their triggers', async ({ page }) => {
  await page.goto(PAGE);
  await page.locator('m3e-dialog-trigger').click();
  await expect(page.locator('m3e-dialog').first()).toHaveJSProperty('open', true);
  await page.keyboard.press('Escape');
  await expect(page.locator('m3e-dialog').first()).toHaveJSProperty('open', false);
  await page.locator('m3e-bottom-sheet-trigger').click();
  await expect(page.locator('m3e-bottom-sheet').first()).toHaveJSProperty('open', true);
});

test.describe('offline via service worker', () => {
  test.use({ serviceWorkers: 'allow' });

  test('test page renders with the network off after the app has installed the worker', async ({ page, context }) => {
    // The app registers sw.js at /next/; it precaches m3e-test.html and the bundle.
    await page.goto('/index.html');
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 15000 });

    await page.goto(PAGE);
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    await context.setOffline(true);

    const errors = collectErrors(page);
    await page.reload();
    await expectAllDefined(page);
    await expect(page.locator('m3e-nav-bar')).toBeVisible();
    await expect(page.locator('m3e-slider')).toBeVisible();
    expect(errors).toEqual([]);
  });
});
