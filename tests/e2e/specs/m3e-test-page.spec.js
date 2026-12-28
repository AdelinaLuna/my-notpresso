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
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(PAGE);
  const theme = page.locator('m3e-theme').first();
  await expect(theme).toHaveAttribute('color', '#C88D4B');
  await expect(theme).toHaveAttribute('scheme', 'dark'); // Auto resolves to the system scheme
  for (const [button, scheme] of [['light', 'light'], ['dark', 'dark'], ['light', 'light'], ['auto', 'dark']]) {
    await page.locator(`[data-scheme="${button}"]`).click();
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

test('each navigation bar item shows an inline SVG icon in its icon slot', async ({ page }) => {
  await page.goto(PAGE);
  await expectAllDefined(page);
  const items = page.locator('m3e-nav-item');
  await expect(items).toHaveCount(4);
  for (let i = 0; i < 4; i++) {
    const icon = items.nth(i).locator('svg[slot="icon"]');
    await expect(icon).toHaveCount(1);
    const box = await icon.boundingBox();
    expect(box.width).toBeGreaterThan(0);
    expect(box.height).toBeGreaterThan(0);
  }
});

test('theme choice and slider value survive a reload', async ({ page }) => {
  await page.goto(PAGE);
  await expectAllDefined(page);
  await page.locator('[data-scheme="dark"]').click();
  const slider = page.getByRole('slider', { name: 'Volume in millilitres' });
  await slider.focus();
  for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowRight');
  await expect.poll(() => page.locator('m3e-slider-thumb').evaluate((t) => t.value)).toBe(70);

  await page.reload();
  await expectAllDefined(page);
  await expect(page.locator('m3e-theme').first()).toHaveAttribute('scheme', 'dark');
  await expect(page.locator('[data-scheme="dark"]')).toHaveAttribute('selected', '');
  await expect(page.locator('[data-scheme="auto"]')).not.toHaveAttribute('selected', '');
  await expect.poll(() => page.locator('m3e-slider-thumb').evaluate((t) => t.value)).toBe(70);
});

test('Android Back closes the bottom sheet instead of leaving the page', async ({ page }) => {
  await page.goto('/index.html');
  await page.goto(PAGE);
  await expectAllDefined(page);
  const sheet = page.locator('m3e-bottom-sheet').first();
  await page.locator('m3e-bottom-sheet-trigger').click();
  await expect(sheet).toHaveJSProperty('open', true);
  await page.goBack();
  await expect(sheet).toHaveJSProperty('open', false);
  expect(page.url()).toContain(PAGE);
});

test('closing the sheet by an action leaves no history entry behind', async ({ page }) => {
  await page.goto('/index.html');
  await page.goto(PAGE);
  await expectAllDefined(page);
  const sheet = page.locator('m3e-bottom-sheet').first();
  await page.locator('m3e-bottom-sheet-trigger').click();
  await expect(sheet).toHaveJSProperty('open', true);
  await page.locator('m3e-list-action', { hasText: 'Brew now' }).click();
  await expect(sheet).toHaveJSProperty('open', false);
  await page.waitForFunction(() => history.state === null);
  await page.goBack();
  await expect(page).toHaveURL(/\/index\.html$/);
});

test('last bottom sheet item clears a browser toolbar over the bottom of the viewport', async ({ page }) => {
  await page.goto(PAGE);
  await expectAllDefined(page);
  // Stand-in for Chrome's bottom toolbar: 56px band over the bottom of the visible (dynamic) viewport.
  await page.evaluate(() => {
    const bar = document.createElement('div');
    bar.id = 'fake-toolbar';
    bar.style.cssText = 'position:fixed;left:0;right:0;top:calc(100dvh - 56px);height:56px;background:#000;z-index:2147483647';
    document.body.append(bar);
  });
  await page.locator('m3e-bottom-sheet-trigger').click();
  await expect(page.locator('m3e-bottom-sheet').first()).toHaveJSProperty('open', true);
  // The sheet slides up from the bottom edge; measure only after the open transition ends.
  await page.locator('m3e-bottom-sheet').first().evaluate(async (sheet) => {
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    await Promise.allSettled(sheet.getAnimations().map((a) => a.finished));
  });
  // Short screens cap the sheet at half the viewport, so the body scrolls: scroll it to the end first.
  await page.locator('m3e-bottom-sheet').first().evaluate((sheet) => { sheet.shadowRoot.querySelector('.body').scrollTop = 1e6; });
  const clean = page.locator('m3e-list-action', { hasText: 'Clean' });
  const box = await clean.boundingBox();
  const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.id, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  expect(hit).not.toBe('fake-toolbar');
});

test('document and bottom sheet are no wider than the viewport at 412px and 360px', async ({ page }) => {
  for (const width of [412, 360]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(PAGE);
    await expectAllDefined(page);
    await page.locator('m3e-bottom-sheet-trigger').click();
    await expect(page.locator('m3e-bottom-sheet').first()).toHaveJSProperty('open', true);
    const widths = await page.evaluate(() => {
      const sheet = document.getElementById('sheet').getBoundingClientRect();
      return { doc: document.documentElement.scrollWidth, view: document.documentElement.clientWidth, sheetRight: sheet.right };
    });
    expect(widths.doc, `document scrollWidth at ${width}px`).toBeLessThanOrEqual(width);
    expect(widths.sheetRight, `sheet right edge at ${width}px`).toBeLessThanOrEqual(width);
  }
});

test('switching back to Auto follows the system again and the choice stays selected', async ({ page }) => {
  const background = () => page.locator('#theme').evaluate((el) => getComputedStyle(el).backgroundColor);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/m3e-test.html');
  await page.waitForFunction(() => customElements.get('m3e-theme'));
  await expect.poll(background).toBe('rgb(18, 13, 8)');

  await page.click('[data-scheme=light]');
  await expect.poll(background).toBe('rgb(255, 248, 244)');
  await expect(page.locator('[data-scheme=light]')).toHaveAttribute('selected', '');

  await page.click('[data-scheme=auto]');
  await expect.poll(background).toBe('rgb(18, 13, 8)');
  await expect(page.locator('[data-scheme=auto]')).toHaveAttribute('selected', '');

  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(background).toBe('rgb(255, 248, 244)');
});

test('theme falls back to dark when the system scheme or the saved choice is unreadable', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('notpresso_m3_prefs', '{"scheme":"bogus"}');
    const real = window.matchMedia.bind(window);
    window.matchMedia = (q) => (q.includes('prefers-color-scheme') ? real('not all') : real(q));
  });
  await page.goto(PAGE);
  await expect(page.locator('m3e-theme').first()).toHaveAttribute('scheme', 'dark');
  await expect(page.locator('[data-scheme=auto]')).toHaveAttribute('selected', '');
});
