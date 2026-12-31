import type { Page } from '@playwright/test';

export const openToolsItem = async (
  page: Page,
  item: 'screener' | 'backtest' | 'analytics',
): Promise<void> => {
  await page.locator('[data-testid="toolbar-tools-button"]').click();
  await page.locator(`[data-testid="tools-open-${item}"]`).click();
};
