import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

for (const splitAcrossPages of [false, true]) {
  test(`completed mixed OCR survives in the editor and both downloads (${splitAcrossPages ? 'two pages' : 'one page'})`, async ({
    page,
  }) => {
    await page.addInitScript(() => localStorage.setItem('deepseek-ocr:api-key', 'sk-browser-test'));
    const text = 'x<y\nCA-240';
    const raw = splitAcrossPages
      ? ['<p>Decision rule</p>', text]
      : [`<p>Decision rule</p>\n${text}`];
    await page.route('https://api.deepseek.com/**', (route) => {
      expect(new URL(route.request().url()).pathname).toBe('/v1/tools/ocr');
      return route.fulfill({
        json: {
          page_count: raw.length,
          pages: raw.map((value, index) => ({ index, text: value, finish_reason: 'stop' })),
        },
      });
    });

    await page.goto('/');
    await page.setInputFiles('#fileInput', 'tests/fixtures/sample.pdf');
    await page.getByTestId('extract-button').click();

    const expected = `Decision rule\n\n${text}`;
    await expect(page.getByTestId('text-editor')).toHaveValue(expected);
    await expect(page.locator('#resultStatus')).toHaveText('Done');

    for (const format of ['txt', 'md'] as const) {
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByTestId(`export-${format}`).click(),
      ]);
      expect(download.suggestedFilename()).toBe(`sample.${format}`);
      expect(await readFile((await download.path())!, 'utf8')).toBe(
        format === 'txt' ? `${expected}\n` : `# sample\n\n${expected}\n`
      );
    }
  });
}
