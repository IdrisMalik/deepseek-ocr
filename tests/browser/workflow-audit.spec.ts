import { expect, test } from '@playwright/test';

test('removing an unprocessed attachment preserves combined edits and removing a result selects the survivor', async ({
  page,
}) => {
  await page.goto('/?demo=1');
  const input = page.locator('#fileInput');
  const attachment = page.getByTestId('attachment');
  const editor = page.getByTestId('text-editor');
  await input.setInputFiles(['tests/fixtures/sample.png', 'tests/fixtures/sample.jpg']);
  await expect(attachment).toHaveCount(2);
  await page.getByTestId('extract-button').click();
  await page.getByRole('button', { name: 'All files', exact: true }).click();
  await editor.fill('My proofread draft');
  await input.setInputFiles('tests/fixtures/sample.jpg');
  await expect(attachment).toHaveCount(3);
  await attachment.nth(2).locator('[data-action=remove]').click();
  await expect(editor).toHaveValue('My proofread draft');
  const removeResult = attachment.nth(0).locator('[data-action=remove]');
  page.once('dialog', async (dialog) => {
    expect(dialog.message()).toContain('discard your edits to All files');
    await dialog.dismiss();
  });
  await removeResult.click();
  await expect(attachment).toHaveCount(2);
  await expect(editor).toHaveValue('My proofread draft');

  page.once('dialog', (dialog) => dialog.accept());
  await removeResult.click();
  await expect(attachment).toHaveCount(1);
  await expect(editor).not.toHaveValue(/^##/);
  await expect(editor).toHaveAttribute('data-export-title', 'sample');
});

test('removing the last failed file removes the batch retry banner even with an unprocessed file remaining', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('deepseek-ocr:api-key', 'sk-offline-test'));
  await page.route('https://api.deepseek.com/v1/tools/ocr', (route) =>
    route.fulfill({ status: 401, json: {} })
  );
  await page.goto('/');
  const input = page.locator('#fileInput');
  const attachment = page.getByTestId('attachment');
  await input.setInputFiles('tests/fixtures/sample.png');
  await expect(attachment).toHaveCount(1);
  await page.getByTestId('extract-button').click();
  const error = page.getByTestId('composer-error');
  await expect(error).toBeVisible();
  await input.setInputFiles('tests/fixtures/sample.jpg');
  await expect(attachment).toHaveCount(2);
  await attachment.nth(0).locator('[data-action=remove]').click();
  await expect(attachment).toHaveCount(1);
  await expect(error).toBeHidden();
});

test('reports when browser storage prevented key replacement or removal', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('deepseek-ocr:api-key', 'sk-old-offline');
    Storage.prototype.setItem = () => {
      throw new DOMException('Storage is unavailable');
    };
    Storage.prototype.removeItem = () => {
      throw new DOMException('Storage is unavailable');
    };
  });
  await page.route('https://api.deepseek.com/models', (route) =>
    route.fulfill({ status: 200, json: {} })
  );
  await page.goto('/');
  await page.locator('#keyButton').click();
  await page.locator('#keyInput').fill('sk-new-offline');
  await page.locator('#keySave').click();
  await expect(page.locator('#keyStatus')).toContainText('this session only');
  await page.locator('#keyClear').click();
  await expect(page.locator('#keyStatus')).toContainText('could not be cleared');
  expect(await page.evaluate(() => localStorage.getItem('deepseek-ocr:api-key'))).toBe(
    'sk-old-offline'
  );
});

test('rotating a failed noncontributor clears the stale Retry banner without losing the combined draft', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('deepseek-ocr:api-key', 'sk-offline-test'));
  let fail = false;
  await page.route('https://api.deepseek.com/v1/tools/ocr', (route) =>
    fail
      ? route.fulfill({ status: 401, json: {} })
      : route.fulfill({
          json: { pages: [{ index: 0, text: 'Good output', finish_reason: 'stop' }] },
        })
  );
  await page.goto('/');
  const input = page.locator('#fileInput');
  const attachment = page.getByTestId('attachment');
  const editor = page.getByTestId('text-editor');
  await input.setInputFiles(['tests/fixtures/sample.png', 'tests/fixtures/sample.jpg']);
  await expect(attachment).toHaveCount(2);
  await page.getByTestId('extract-button').click();
  await page.getByRole('button', { name: 'All files', exact: true }).click();
  fail = true;
  await input.setInputFiles('tests/fixtures/sample.webp');
  await expect(attachment).toHaveCount(3);
  await page.getByTestId('extract-button').click();
  const error = page.getByTestId('composer-error');
  await expect(error).toBeVisible();
  await editor.fill('My proofread draft');
  await attachment.nth(2).locator('[data-action=rotate]').click();
  await expect(editor).toHaveValue('My proofread draft');
  await expect(error).toBeHidden();
});

test('rotating or rerunning contributing results does not discard a combined edit without consent', async ({
  page,
}) => {
  await page.goto('/?demo=1');
  const attachment = page.getByTestId('attachment');
  const editor = page.getByTestId('text-editor');
  await page
    .locator('#fileInput')
    .setInputFiles(['tests/fixtures/sample.png', 'tests/fixtures/sample.jpg']);
  await expect(attachment).toHaveCount(2);
  const extract = page.getByTestId('extract-button');
  await extract.click();
  await page.getByRole('button', { name: 'All files', exact: true }).click();
  await editor.fill('My proofread draft');

  for (const action of [attachment.first().locator('[data-action=rotate]'), extract]) {
    const dialog = page.waitForEvent('dialog');
    const clicked = action.click();
    const confirmation = await dialog;
    const message = confirmation.message();
    await confirmation.dismiss();
    await clicked;
    expect(message).toContain('discard your edits to All files');
    await expect(editor).toHaveValue('My proofread draft');
  }

  page.once('dialog', (confirmation) => confirmation.accept());
  await extract.click();
  await expect(editor).toHaveValue(/Demo mode/);
});

test('demo key settings do not read or remove a saved live-mode key', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('deepseek-ocr:api-key', 'sk-previous-live-key');
  });
  await page.goto('/?demo=1');
  await page.locator('#keyButton').click();
  await expect(page.locator('#keyInput')).toHaveValue('');
  await page.getByTestId('key-clear').click();
  expect(await page.evaluate(() => localStorage.getItem('deepseek-ocr:api-key'))).toBe(
    'sk-previous-live-key'
  );
});
