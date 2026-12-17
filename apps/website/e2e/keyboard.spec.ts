import { expect, test } from '@playwright/test';

test.describe('Keyboard journeys', () => {
  test('skip link is first and content is reachable within 15 stops', async ({ page }) => {
    await page.goto('/docs/getting-started');

    await page.keyboard.press('Tab');
    const firstLabel = await page.evaluate(() => document.activeElement?.textContent?.trim());
    expect(firstLabel).toContain('Skip to Content');

    await page.keyboard.press('Enter');
    let reachedContent = false;
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press('Tab');
      reachedContent = await page.evaluate(() => {
        const active = document.activeElement;
        return !!active && !!active.closest('#nd-page');
      });
      if (reachedContent) break;
    }
    expect(reachedContent).toBe(true);
  });

  test('arrow keys move through the sidebar tree', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/docs/getting-started');

    const firstLink = page.locator('aside a[href="/docs/getting-started/comparison"]:visible');
    await firstLink.focus();
    await expect(firstLink).toBeFocused();

    await page.keyboard.press('ArrowDown');
    const afterDown = await page.evaluate(() => document.activeElement?.getAttribute('href'));
    expect(afterDown).not.toBe('/docs/getting-started/comparison');

    await page.keyboard.press('ArrowUp');
    await expect(firstLink).toBeFocused();
  });

  test('search closes with Escape and restores focus to the trigger', async ({ page }) => {
    await page.goto('/docs/getting-started');

    const trigger = page.getByRole('button', { name: 'Search', exact: true });
    await trigger.focus();
    await trigger.click();
    await expect(page.getByRole('combobox', { name: 'Search' })).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.getByRole('combobox', { name: 'Search' })).toBeHidden();
    await expect(trigger).toBeFocused();
  });
});
