import { expect, test } from '@playwright/test';

function parseRgb(value: string): [number, number, number] {
  const hex = value.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const c = hex[1].length === 3 ? hex[1].split('').map((ch) => ch + ch).join('') : hex[1];
    return [parseInt(c.slice(0, 2), 16), parseInt(c.slice(2, 4), 16), parseInt(c.slice(4, 6), 16)];
  }
  const match = value.match(/[\d.]+/g);
  if (!match || match.length < 3) throw new Error(`Cannot parse color: ${value}`);
  return [Number(match[0]), Number(match[1]), Number(match[2])];
}

function luminance([r, g, b]: [number, number, number]): number {
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(parseRgb(a)), luminance(parseRgb(b))].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

async function setTheme(page: import('@playwright/test').Page, theme: 'light' | 'dark') {
  await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
}

test.describe('Rendered design-system checks', () => {
  test('small labels meet AA contrast in both themes', async ({ page }) => {
    for (const theme of ['light', 'dark'] as const) {
      await setTheme(page, theme);
      await page.goto('/docs/getting-started');
      await expect(page.getByRole('heading', { level: 1, name: 'Introduction' })).toBeVisible();

      const ratios = await page.evaluate(() => {
        const root = getComputedStyle(document.documentElement);
        const pick = (sel: string) => {
          const el = document.querySelector(sel);
          return el ? getComputedStyle(el).color : null;
        };
        const eyebrow = [...document.querySelectorAll('#nd-page p')].find(
          (e) => e.textContent.trim() === 'Start here',
        );
        return {
          card: root.getPropertyValue('--surface-card').trim(),
          page: root.getPropertyValue('--surface-page').trim(),
          eyebrow: eyebrow ? getComputedStyle(eyebrow).color : null,
          tocTitle: pick('[class*="grid-area:toc"] > h3') ?? pick('#toc-title'),
        };
      });

      expect(ratios.eyebrow).not.toBeNull();
      expect(contrast(ratios.eyebrow!, ratios.card)).toBeGreaterThanOrEqual(4.5);
      if (ratios.tocTitle) {
        expect(contrast(ratios.tocTitle, ratios.page)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  test('H2 colour is uniform across docs, skills, and blog pages', async ({ page }) => {
    await setTheme(page, 'light');
    const colors: string[] = [];
    for (const url of [
      '/docs/getting-started',
      '/skills/nextrush',
      '/blog/status-and-headers-on-the-response-call',
    ]) {
      await page.goto(url);
      const color = await page.evaluate(() => {
        const h2 = document.querySelector('.prose h2, article h2, main h2');
        return h2 ? getComputedStyle(h2).color : null;
      });
      expect(color, url).not.toBeNull();
      colors.push(color!);
    }
    expect(new Set(colors).size).toBe(1);
  });

  test('unknown URL renders branded recovery with 404 status', async ({ page }) => {
    const response = await page.goto('/this-page-does-not-exist-xyz');
    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: 'This page could not be found' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Documentation home' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Getting started' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Search', exact: true })).toBeVisible();
  });

  test('search and Ask AI overlays are mutually exclusive', async ({ page }) => {
    await page.goto('/docs/getting-started');

    await page.getByRole('button', { name: 'Ask AI' }).click();
    await expect(page.getByPlaceholder('How do I add authentication?')).toBeVisible();

    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.getByPlaceholder('How do I add authentication?')).toBeHidden();
    await expect(page.getByRole('combobox', { name: 'Search' })).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.getByRole('combobox', { name: 'Search' })).toBeHidden();

    await page.getByRole('button', { name: 'Ask AI' }).click();
    await expect(page.getByPlaceholder('How do I add authentication?')).toBeVisible();
    expect(await page.getByRole('combobox', { name: 'Search' }).count()).toBe(0);
  });

  test('sidebar marks the current page active on nested routes', async ({ page }) => {
    await page.goto('/docs/concepts/application');
    const active = page.locator('aside a[data-active="true"]');
    await expect(active).toBeVisible();
    await expect(active).toHaveAttribute('href', '/docs/concepts/application');
  });
});
