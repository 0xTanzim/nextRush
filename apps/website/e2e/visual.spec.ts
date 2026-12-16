import { expect, test, type Page } from '@playwright/test';

const PAGES = [
  { name: 'tutorial', url: '/docs/getting-started/quick-start' },
  { name: 'guide', url: '/docs/guides/api-development/rest-api' },
  { name: 'concept', url: '/docs/concepts/application' },
  { name: 'reference', url: '/docs/reference' },
  { name: 'comparison', url: '/docs/getting-started/comparison' },
  { name: 'blog', url: '/blog/status-and-headers-on-the-response-call' },
] as const;

async function shoot(
  page: Page,
  name: string,
  url: string,
  theme: 'light' | 'dark',
  viewport: { width: number; height: number },
) {
  await page.setViewportSize(viewport);
  await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
  await page.goto(url);
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('h1').first()).toBeVisible();
  await page.waitForTimeout(300);
  await expect(page).toHaveScreenshot(`${name}-${theme}-${viewport.width}.png`, {
    animations: 'disabled',
    caret: 'hide',
    mask: [page.locator('[data-next-badge-root]')],
    maxDiffPixelRatio: 0.02,
  });
}

test.describe('Visual baselines', () => {
  for (const { name, url } of PAGES) {
    test(`baseline ${name}`, async ({ page }) => {
      await shoot(page, name, url, 'light', { width: 1440, height: 900 });
      await shoot(page, name, url, 'dark', { width: 1440, height: 900 });
      await shoot(page, name, url, 'light', { width: 390, height: 844 });
    });
  }
});
