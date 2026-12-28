/** Long-press the handle, then drag it to just above the middle of `target`. */
export async function dragAbove(page, handle, target) {
  await target.scrollIntoViewIfNeeded();
  await handle.hover();
  await page.mouse.down();
  await page.waitForTimeout(400); // the press must be held before the drag starts
  const box = await target.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 4, { steps: 8 });
  await page.mouse.up();
}
