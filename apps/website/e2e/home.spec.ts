import { expect, test } from '@playwright/test';

test.describe('Homepage adoption and navigation', () => {
  test('uses one main landmark and explains its value proposition', async ({ page }) => {
    await page.goto('/');

    await expect(page.locator('main')).toHaveCount(1);
    await expect(page.getByRole('region', { name: /Build backend systems with explicit control/ })).toBeVisible();
    await expect(page.getByText('Zero third-party runtime dependencies', { exact: true })).toBeVisible();
  });

  test('keeps the mobile home link named and comfortably tappable', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/');

    const homeLink = page.getByRole('link', { name: 'NextRush home' });
    await expect(homeLink).toBeVisible();
    await expect(homeLink).toHaveAttribute('aria-label', 'NextRush home');

    const box = await homeLink.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(24);
    expect(box?.height).toBeGreaterThanOrEqual(24);
  });

  test('skip link bypasses the header and the active nav item is announced', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#nd-home-layout')).toHaveAttribute('tabindex', '-1');

    await page.keyboard.press('Tab');
    const firstLabel = await page.evaluate(() => document.activeElement?.textContent?.trim());
    expect(firstLabel).toBe('Skip to content');

    await page.keyboard.press('Enter');
    await expect(page.locator('#nd-home-layout')).toBeFocused();

    await page.goto('/packages');
    const nav = page.getByRole('navigation', { name: 'Site navigation' });
    await expect(nav.getByRole('link', { name: 'Packages' })).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByRole('link', { name: 'Documentation' })).not.toHaveAttribute('aria-current', 'page');
  });

  test('announces the selected package manager', async ({ page }) => {
    await page.goto('/');

    const pnpm = page.getByRole('button', { name: 'pnpm' });
    const npm = page.getByRole('button', { name: 'npm', exact: true });

    await expect(pnpm).toHaveAttribute('aria-pressed', 'true');
    await npm.click();
    await expect(pnpm).toHaveAttribute('aria-pressed', 'false');
    await expect(npm).toHaveAttribute('aria-pressed', 'true');
  });
});
