import { expect, test } from '@playwright/test';

test.describe('Docs site smoke', () => {
  test('home and docs root load', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'Build backend systems with explicit control.' })).toBeVisible();
    await page.goto('/docs');
    await expect(page.getByRole('heading', { level: 1, name: 'NextRush Documentation' })).toBeVisible();
  });
});

test.describe('Getting started — layout and UX', () => {
  test('introduction: hero, comparison pointer, and steps', async ({ page }) => {
    await page.goto('/docs/getting-started');
    await expect(page.getByRole('heading', { level: 1, name: 'Introduction' })).toBeVisible();
    await expect(page.getByText('Start here')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Core mental model' })).toBeVisible();
    await expect(page.locator('#nd-page').getByRole('link', { name: 'How NextRush compares' })).toBeVisible();
  });

  test('comparison page: framework trade-off sections', async ({ page }) => {
    await page.goto('/docs/getting-started/comparison');
    await expect(page.getByRole('heading', { level: 1, name: 'How NextRush compares' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Where other frameworks trade off' })).toBeVisible();
    await expect(page.getByText('Express', { exact: true })).toBeVisible();
  });

  test('framework overview: stats strip and highlight cards', async ({ page }) => {
    await page.goto('/docs/getting-started/overview');
    await expect(page.getByRole('heading', { level: 1, name: 'Framework Overview' })).toBeVisible();
    await expect(
      page.locator('.doc-hero').getByText('Framework overview', { exact: true }),
    ).toBeVisible();
    await expect(page.getByText('Reproducible', { exact: true })).toBeVisible();
    await expect(page.getByText('Zero core dependencies')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Why NextRush' })).toBeVisible();
  });

  test('installation path CTA stays readable across themes and hover', async ({ page }) => {
    await page.goto('/docs/getting-started/installation');

    const cta = page.getByRole('link', { name: 'Use this →' });
    const themeToggle = page.getByRole('button', { name: 'Toggle theme' }).first();

    for (const theme of ['dark', 'light']) {
      const isDark = await page.locator('html').evaluate((html) => html.classList.contains('dark'));
      if (isDark !== (theme === 'dark')) await themeToggle.click();

      await expect(cta).toHaveCSS('color', 'rgb(255, 255, 255)');
      const baseBackground = await cta.evaluate((element) => getComputedStyle(element).backgroundColor);

      await cta.hover();

      const hoverBackground = await cta.evaluate((element) => getComputedStyle(element).backgroundColor);
      expect(hoverBackground).not.toBe(baseBackground);
    }
  });
});
