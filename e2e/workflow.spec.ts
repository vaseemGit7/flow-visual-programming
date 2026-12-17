import { expect, test, type Page } from '@playwright/test';

/**
 * End-to-end workflow: build a small program through the real UI, run it,
 * check the output, save it, reload the page, reopen it and run it again.
 * Node ids are deterministic (n1, n2, ...) because the core derives them from
 * the graph, so a fresh "New" graph always starts with the entry as n1.
 */

async function newProgram(page: Page) {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByTestId('new-button').click();
  await expect(page.locator('[data-testid^="node-"]')).toHaveCount(1);
  await expect(page.getByTestId('node-n1')).toHaveAttribute('data-node-type', 'flow.entry');
}

async function addNode(page: Page, type: string, expectedId: string) {
  await page.getByTestId(`palette-${type}`).click();
  await expect(page.getByTestId(`node-${expectedId}`)).toBeVisible();
}

async function connectPorts(page: Page, from: string, to: string) {
  const before = await page.locator('[data-testid^="edge-"]').count();
  await page.getByTestId(`port-${from}`).click();
  await page.getByTestId(`port-${to}`).click();
  await expect(page.locator('[data-testid^="edge-"]')).toHaveCount(before + 1);
}

async function selectNode(page: Page, id: string) {
  // Click the node's title area (top-left), away from ports.
  await page.getByTestId(`node-${id}`).locator('text').first().click();
}

async function setNumber(page: Page, nodeId: string, value: string) {
  await selectNode(page, nodeId);
  const input = page.getByTestId('config-value');
  await input.fill(value);
  await input.blur();
}

/** Entry -> Print(Number(2) + Number(3)) */
async function buildAddProgram(page: Page) {
  await newProgram(page);
  await addNode(page, 'value.number', 'n2');
  await setNumber(page, 'n2', '2');
  await addNode(page, 'value.number', 'n3');
  await setNumber(page, 'n3', '3');
  await addNode(page, 'math.arithmetic', 'n4');
  await addNode(page, 'io.print', 'n5');

  await connectPorts(page, 'n1-out-next', 'n5-in-in');
  await connectPorts(page, 'n2-out-out', 'n4-in-a');
  await connectPorts(page, 'n3-out-out', 'n4-in-b');
  await connectPorts(page, 'n4-out-out', 'n5-in-value');
}

async function run(page: Page) {
  await page.getByTestId('run-button').click();
}

test('build, connect, run, save, reload and reopen a program', async ({ page }) => {
  await buildAddProgram(page);
  await expect(page.getByTestId('problem')).toHaveCount(0);

  await run(page);
  await expect(page.getByTestId('run-status')).toHaveText('completed');
  await expect(page.getByTestId('output-line')).toHaveText(['5']);

  // Change the operation and re-run: output must follow the graph, not a canned value.
  await selectNode(page, 'n4');
  await page.getByTestId('config-op').selectOption('mul');
  await run(page);
  await expect(page.getByTestId('output-line')).toHaveText(['6']);

  // Save, reload, reopen.
  await page.getByTestId('project-name-input').fill('e2e-demo');
  await page.getByTestId('save-button').click();
  await page.reload();
  await page.getByTestId('new-button').click();
  await expect(page.locator('[data-testid^="node-"]')).toHaveCount(1);

  await page.getByTestId('open-select').selectOption('e2e-demo');
  await page.getByTestId('open-button').click();
  await expect(page.locator('[data-testid^="node-"]')).toHaveCount(5);
  await expect(page.locator('[data-testid^="edge-"]')).toHaveCount(4);

  await run(page);
  await expect(page.getByTestId('run-status')).toHaveText('completed');
  await expect(page.getByTestId('output-line')).toHaveText(['6']);
});

test('incompatible connections are refused and invalid graphs do not run', async ({ page }) => {
  await newProgram(page);
  await addNode(page, 'value.string', 'n2');
  await addNode(page, 'math.arithmetic', 'n3');
  await addNode(page, 'io.print', 'n4');

  // string -> number input is a type mismatch: no edge is created.
  await page.getByTestId('port-n2-out-out').click();
  await page.getByTestId('port-n3-in-a').click();
  await expect(page.locator('[data-testid^="edge-"]')).toHaveCount(0);
  await expect(page.getByTestId('message')).toContainText(/mismatch/i);

  // Print is reachable but its value is unconnected: running reports invalid.
  await connectPorts(page, 'n1-out-next', 'n4-in-in');
  await run(page);
  await expect(page.getByTestId('run-status')).toHaveText('invalid');
  await expect(page.getByTestId('output-line')).toHaveCount(0);
  await expect(page.getByTestId('problem').filter({ hasText: /not connected/ })).not.toHaveCount(0);
});

test('delete, undo and redo graph edits', async ({ page }) => {
  await buildAddProgram(page);
  await selectNode(page, 'n4');
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('node-n4')).toHaveCount(0);
  await expect(page.locator('[data-testid^="edge-"]')).toHaveCount(1);

  await page.getByTestId('undo-button').click();
  await expect(page.getByTestId('node-n4')).toBeVisible();
  await expect(page.locator('[data-testid^="edge-"]')).toHaveCount(4);

  await page.getByTestId('redo-button').click();
  await expect(page.getByTestId('node-n4')).toHaveCount(0);
});

test('export and import a project file; malformed files are rejected', async ({ page }, testInfo) => {
  await buildAddProgram(page);
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('export-button').click();
  const download = await downloadPromise;
  const path = testInfo.outputPath('exported.flow.json');
  await download.saveAs(path);

  await page.getByTestId('new-button').click();
  await expect(page.locator('[data-testid^="node-"]')).toHaveCount(1);

  await page.getByTestId('import-input').setInputFiles(path);
  await expect(page.locator('[data-testid^="node-"]')).toHaveCount(5);
  await run(page);
  await expect(page.getByTestId('output-line')).toHaveText(['5']);

  // A file from a future schema version is rejected and the current graph is kept.
  await page.getByTestId('import-input').setInputFiles({
    name: 'future.flow.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ format: 'flow-project', schemaVersion: 99, graph: {} })),
  });
  await expect(page.getByTestId('message')).toContainText('99');
  await expect(page.locator('[data-testid^="node-"]')).toHaveCount(5);

  // Garbage is rejected too.
  await page.getByTestId('import-input').setInputFiles({
    name: 'broken.flow.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{ not json'),
  });
  await expect(page.getByTestId('message')).toContainText(/JSON/);
  await expect(page.locator('[data-testid^="node-"]')).toHaveCount(5);
});
