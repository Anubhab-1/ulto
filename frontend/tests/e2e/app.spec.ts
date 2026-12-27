import { expect, test } from '@playwright/test';

test.describe('Ulto PWA smoke flow', () => {
  test('home screen renders, enforces safety gate, creates session, and persists across reload', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');

    // Home screen renders branding and primary session creation action.
    await expect(page.getByText(/Ulto/i).first()).toBeVisible();
    const newSessionBtn = page.getByRole('button', { name: /new teardown|new session|live capture/i }).first();
    await expect(newSessionBtn).toBeVisible();
    await newSessionBtn.click();

    // Fill required object name and advance to the mandatory safety gate.
    const setupDialog = page.getByRole('dialog', { name: 'New teardown session' });
    const titleInput = setupDialog.locator('#session-title');
    await expect(titleInput).toBeVisible();
    await titleInput.fill('E2E Test Keyboard');
    await setupDialog.getByRole('button', { name: /continue|next|safety/i }).click();

    // Safety gate blocks progression until every required checkbox is checked.
    const safetyDialog = page.getByRole('dialog', { name: 'Safety gate' });
    await expect(safetyDialog).toBeVisible();
    const confirmBtn = safetyDialog.getByRole('button', { name: /confirm & open capture/i });
    await expect(confirmBtn).toBeDisabled();

    const checkboxes = safetyDialog.locator('input[type="checkbox"]');
    const count = await checkboxes.count();
    expect(count).toBeGreaterThanOrEqual(4);
    for (let i = 0; i < count; i += 1) {
      await checkboxes.nth(i).check();
    }
    await expect(confirmBtn).toBeEnabled();
    await confirmBtn.click();

    // Capture workspace opens cleanly with the red hazard halt button present.
    await expect(page.getByRole('button', { name: /halt/i }).first()).toBeVisible();

    // Reloading the page keeps the created session persisted in IndexedDB.
    await page.goto('/');
    await expect(page.getByText('E2E Test Keyboard')).toBeVisible();

    expect(errors).toEqual([]);
  });
});
