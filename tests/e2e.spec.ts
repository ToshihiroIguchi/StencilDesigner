import { test, expect } from '@playwright/test';

test('StencilDesigner loads and has primary UI elements', async ({ page }) => {
  await page.goto('/');

  // Check header
  await expect(page.locator('h1')).toHaveText('StencilDesigner');

  // Check tools
  const tools = ['Select', 'Line', 'Box', 'Circle', 'Arc', 'Measure'];
  for (const tool of tools) {
    await expect(page.locator(`button[title="${tool}"]`)).toBeVisible();
  }

  // Check initial tabs
  await expect(page.locator('text=Load Info')).toBeVisible();

  // Try saving
  await expect(page.locator('text=Save').first()).toBeVisible();
  await expect(page.locator('text=DXF').first()).toBeVisible();
  await expect(page.locator('text=SVG').first()).toBeVisible();
});

test('Drawing a box updates the selection info', async ({ page }) => {
  await page.goto('/');

  // Select Box tool
  await page.locator('button[title="Box"]').click();
  
  // Click and drag on canvas
  const canvas = page.locator('.main-canvas');
  await canvas.dragTo(canvas, {
    sourcePosition: { x: 100, y: 100 },
    targetPosition: { x: 200, y: 200 },
  });

  // Switch back to select tool
  await page.locator('button[title="Select"]').click();
  
  // Click on the box to select it
  await canvas.click({ position: { x: 150, y: 100 } });

  // verify the properties panel shows operations
  await expect(page.locator('text=Operations')).toBeVisible();
  await expect(page.locator('text=OFFSET / FILLET SETTINGS')).toBeVisible();
});
