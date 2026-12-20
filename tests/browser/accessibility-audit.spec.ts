import { expect, test } from '@playwright/test';

test('keyboard focus has an outline when forced colors suppress shadows', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto('/?demo=1');

  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const key = page.getByRole('button', { name: 'DeepSeek API key settings' });
  await expect(key).toBeFocused();
  await expect(key).toHaveCSS('outline-style', 'solid');
  await expect(key).toHaveCSS('outline-width', '2px');

  const standard = page.getByRole('radio', { name: 'Standard text' });
  for (let i = 0; i < 10; i++) {
    if (await standard.evaluate((radio) => radio === document.activeElement)) break;
    await page.keyboard.press('Tab');
  }
  await expect(standard).toBeFocused();
  await expect(page.locator('label[for="modeStandard"]')).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('ArrowRight');
  const rich = page.getByRole('radio', { name: 'Rich layout' });
  await expect(rich).toBeFocused();
  await expect(rich).toBeChecked();
  await expect(page.locator('label[for="modeRich"]')).toHaveCSS('outline-width', '2px');
});

test.use({ hasTouch: true, viewport: { width: 360, height: 760 } });

test('failed file keeps actual rotate, retry, and remove controls usable on narrow touch layouts', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('deepseek-ocr:api-key', 'sk-browser-test'));
  let requests = 0;
  await page.route('**/v1/tools/ocr', async (route) => {
    requests++;
    await route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({ error: { message: 'Invalid file' } }),
    });
  });
  await page.goto('/');
  await page.locator('#fileInput').setInputFiles('tests/fixtures/sample.png');
  await page.getByRole('button', { name: 'Extract text' }).tap();
  const file = page.getByTestId('attachment');
  const action = (name: string) => file.locator(`[data-action="${name}"]`);
  await expect(action('retry')).toBeVisible();
  await action('rotate').tap();
  await expect(action('retry')).toHaveCount(0);
  await page.getByRole('button', { name: 'Extract text' }).tap();
  await expect(action('retry')).toBeVisible();
  await action('retry').tap();
  await expect.poll(() => requests).toBe(3);
  await action('remove').tap();
  await expect(file).toHaveCount(0);
});
