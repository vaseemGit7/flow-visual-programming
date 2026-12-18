import { expect, test } from '@playwright/test';

/**
 * Long runs execute in slices and can be stopped; the step limit is configurable.
 * Uses the CLI fixture `infinite-loop` (counts i upward until 1e9).
 */
test('a long run can be stopped and keeps its partial output', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('import-input').setInputFiles('tests/fixtures/infinite-loop.flow.json');
  await expect(page.locator('[data-testid^="node-"]')).not.toHaveCount(1);

  const maxSteps = page.getByTestId('max-steps-input');
  await maxSteps.fill('10000000');
  await maxSteps.press('Enter');

  await page.getByTestId('run-button').click();
  await expect(page.getByTestId('stop-button')).toBeVisible();
  await expect(page.getByTestId('run-status')).toHaveText('running');
  // Let it make visible progress, then stop.
  await expect(page.getByTestId('output-line').first()).toBeVisible();
  await page.getByTestId('stop-button').click();

  await expect(page.getByTestId('run-button')).toBeVisible();
  await expect(page.getByTestId('run-status')).toHaveText('stopped');
  await expect(page.getByTestId('message')).toContainText(/stopped by user/i);
  const steps = Number((await page.locator('.console-head .muted').first().textContent())?.replace(/\D/g, ''));
  expect(steps).toBeGreaterThan(0);
  expect(steps).toBeLessThan(10_000_000);
});

test('the step limit field controls when a run stops', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('import-input').setInputFiles('tests/fixtures/infinite-loop.flow.json');
  const maxSteps = page.getByTestId('max-steps-input');
  await maxSteps.fill('40');
  await maxSteps.press('Enter');
  await page.getByTestId('run-button').click();
  await expect(page.getByTestId('run-status')).toHaveText('step_limit');
  await expect(page.getByTestId('runtime-error')).toContainText('STEP_LIMIT');
  // Entry + 13 iterations of (branch, print, set) = 40 steps → 13 printed lines.
  await expect(page.getByTestId('output-line')).toHaveCount(13);
});

test('problems list related locations that select what they point at', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByTestId('new-button').click();
  // A second Program Entry (n2) is an error whose related location is the first entry (n1).
  await page.getByTestId('palette-flow.entry').click();
  const problem = page.getByTestId('problem').filter({ hasText: 'exactly one Program Entry' });
  await expect(problem).toHaveCount(1);
  const related = problem.getByTestId('problem-related').getByRole('button');
  await expect(related).toHaveCount(1);
  await related.click();
  await expect(page.getByTestId('node-n1')).toHaveClass(/selected/);
});
