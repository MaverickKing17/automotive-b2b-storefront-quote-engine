import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire('/usr/local/share/bun-global/node_modules/playwright/package.json');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = require('playwright') as { chromium: { launch: (opts: { headless: boolean }) => Promise<any> } };

const BASE_URL = 'http://127.0.0.1:3000/';

async function assertMixedCardAndDrawerConsistency(page: any) {
  const ast104Card = page.getByTestId('card-fitment-AST-104');
  const ast640Card = page.getByTestId('card-fitment-AST-640');
  const ast208Card = page.getByTestId('card-fitment-AST-208');
  const ast422Card = page.getByTestId('card-fitment-AST-422');

  assert.equal(await ast104Card.getAttribute('data-fitment-tone'), 'mixed');
  assert.equal(
    (await ast104Card.innerText()).trim(),
    'Mixed attached-vehicle status (1 verified, 1 requires confirmation)'
  );
  assert.equal(await ast640Card.getAttribute('data-fitment-tone'), 'mixed');
  assert.equal(
    (await ast640Card.innerText()).trim(),
    'Mixed attached-vehicle status (1 verified, 1 requires confirmation)'
  );
  assert.equal(await ast208Card.getAttribute('data-fitment-tone'), 'warning');
  assert.equal(
    (await ast208Card.innerText()).trim(),
    'Requires confirmation (all 2 attached groups)'
  );
  assert.equal(await ast422Card.getAttribute('data-fitment-tone'), 'not-compatible');
  assert.equal(
    (await ast422Card.innerText()).trim(),
    'Not compatible on-vehicle (all 2 attached groups — depot unit)'
  );

  // Open Quote Drawer and verify per-group fitment aligns with product cards
  await page.getByTestId('header-quote-list-btn').click();
  await page.getByTestId('quote-drawer').waitFor({ state: 'visible' });

  const ast104LineText = await page.getByTestId('drawer-line-AST-104').innerText();
  assert.match(ast104LineText, /2025 Rivian EDV 700[\s\S]*Verified — sample fitment matrix/);
  assert.match(
    ast104LineText,
    /2025 Ford Transit 350[\s\S]*Requires confirmation — conditional vehicle profile/
  );

  const ast208LineText = await page.getByTestId('drawer-line-AST-208').innerText();
  assert.match(
    ast208LineText,
    /2025 Rivian EDV 700[\s\S]*Requires confirmation — SKU not verified for this vehicle/
  );
  assert.match(
    ast208LineText,
    /2025 Ford Transit 350[\s\S]*Requires confirmation — conditional vehicle profile/
  );

  const ast422LineText = await page.getByTestId('drawer-line-AST-422').innerText();
  assert.match(
    ast422LineText,
    /2025 Rivian EDV 700[\s\S]*Not compatible — stationary depot unit \(not on-vehicle\)/
  );
  assert.match(
    ast422LineText,
    /2025 Ford Transit 350[\s\S]*Not compatible — stationary depot unit \(not on-vehicle\)/
  );

  await page.getByLabel('Close quote drawer').click();
  await page.getByTestId('quote-drawer').waitFor({ state: 'hidden' });
}

async function run() {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });

    // 1. Baseline 0 attached vehicle groups & 0 checked vehicle
    assert.equal(await page.getByTestId('card-fitment-AST-104').getAttribute('data-fitment-tone'), 'neutral');
    assert.equal((await page.getByTestId('card-fitment-AST-104').innerText()).trim(), 'Select vehicle to check fitment');
    assert.equal(await page.getByTestId('card-fitment-AST-422').getAttribute('data-fitment-tone'), 'neutral');
    assert.equal(
      (await page.getByTestId('card-fitment-AST-422').innerText()).trim(),
      'Stationary depot unit — OCPP site check'
    );

    // 2a. Finder-to-card immediate sync BEFORE attaching (Verified vehicle: 2025 Rivian EDV 700 Commercial EV)
    await page.selectOption('#fitment-year', '2025');
    await page.selectOption('#fitment-make', 'Rivian');
    await page.selectOption('#fitment-model', 'EDV 700');
    await page.selectOption('#fitment-class', 'Commercial EV');
    await page.locator('#fitment button[type="submit"]').click();
    assert.match(await page.getByTestId('fitment-result-panel').innerText(), /Verified/i);

    assert.equal(await page.getByTestId('card-fitment-AST-104').getAttribute('data-fitment-tone'), 'verified');
    assert.equal(
      (await page.getByTestId('card-fitment-AST-104').innerText()).trim(),
      'Verified — 2025 Rivian EDV 700 (checked)'
    );
    assert.equal(await page.getByTestId('card-fitment-AST-640').getAttribute('data-fitment-tone'), 'verified');
    assert.equal(
      (await page.getByTestId('card-fitment-AST-640').innerText()).trim(),
      'Verified — 2025 Rivian EDV 700 (checked)'
    );
    assert.equal(await page.getByTestId('card-fitment-AST-208').getAttribute('data-fitment-tone'), 'warning');
    assert.equal(
      (await page.getByTestId('card-fitment-AST-208').innerText()).trim(),
      'Requires confirmation — 2025 Rivian EDV 700 (checked)'
    );
    assert.equal(await page.getByTestId('card-fitment-AST-422').getAttribute('data-fitment-tone'), 'not-compatible');
    assert.equal(
      (await page.getByTestId('card-fitment-AST-422').innerText()).trim(),
      'Not compatible on-vehicle — 2025 Rivian EDV 700 (checked — depot unit)'
    );

    // Reload while checked (unattached) -> finder result and cards stay consistent
    await page.reload({ waitUntil: 'networkidle' });
    assert.match(await page.getByTestId('fitment-result-panel').innerText(), /Verified/i);
    assert.equal(await page.getByTestId('card-fitment-AST-104').getAttribute('data-fitment-tone'), 'verified');
    assert.equal(
      (await page.getByTestId('card-fitment-AST-104').innerText()).trim(),
      'Verified — 2025 Rivian EDV 700 (checked)'
    );

    // 2b. Changing a dropdown immediately clears stale checked fitment on cards
    await page.selectOption('#fitment-model', 'EDV 500');
    assert.equal(await page.getByTestId('fitment-result-panel').count(), 0);
    assert.equal(await page.getByTestId('card-fitment-AST-104').getAttribute('data-fitment-tone'), 'neutral');
    assert.equal((await page.getByTestId('card-fitment-AST-104').innerText()).trim(), 'Select vehicle to check fitment');
    assert.equal(await page.getByTestId('card-fitment-AST-422').getAttribute('data-fitment-tone'), 'neutral');

    // 2c. Checking Requires Confirmation vehicle (2025 Ford Transit 350) updates cards accurately without inventing fitment
    await page.selectOption('#fitment-year', '2025');
    await page.selectOption('#fitment-make', 'Ford');
    await page.selectOption('#fitment-model', 'Transit 350');
    await page.selectOption('#fitment-class', 'Cargo Van');
    await page.locator('#fitment button[type="submit"]').click();
    assert.match(await page.getByTestId('fitment-result-panel').innerText(), /Requires confirmation/i);
    assert.equal(await page.getByTestId('card-fitment-AST-104').getAttribute('data-fitment-tone'), 'warning');
    assert.equal(
      (await page.getByTestId('card-fitment-AST-104').innerText()).trim(),
      'Requires confirmation — 2025 Ford Transit 350 (checked)'
    );
    assert.equal(await page.getByTestId('card-fitment-AST-422').getAttribute('data-fitment-tone'), 'not-compatible');

    // 2d. Clicking Clear button immediately clears finder and resets cards to baseline
    await page.getByTestId('fitment-clear-btn').click();
    assert.equal(await page.getByTestId('fitment-result-panel').count(), 0);
    assert.equal(await page.getByTestId('card-fitment-AST-104').getAttribute('data-fitment-tone'), 'neutral');
    assert.equal((await page.getByTestId('card-fitment-AST-104').innerText()).trim(), 'Select vehicle to check fitment');
    assert.equal(await page.getByTestId('card-fitment-AST-422').getAttribute('data-fitment-tone'), 'neutral');

    // 2e. Check Verified vehicle again, verify card sync, then attach -> preserves compatible card states
    await page.selectOption('#fitment-year', '2025');
    await page.selectOption('#fitment-make', 'Rivian');
    await page.selectOption('#fitment-model', 'EDV 700');
    await page.selectOption('#fitment-class', 'Commercial EV');
    await page.locator('#fitment button[type="submit"]').click();
    assert.equal(await page.getByTestId('card-fitment-AST-104').getAttribute('data-fitment-tone'), 'verified');
    await page.locator('#fitment').getByRole('button', { name: /Attach vehicle to quote/i }).click();

    assert.equal(await page.getByTestId('card-fitment-AST-104').getAttribute('data-fitment-tone'), 'verified');
    assert.equal((await page.getByTestId('card-fitment-AST-104').innerText()).trim(), 'Verified (1 attached group)');
    assert.equal(await page.getByTestId('card-fitment-AST-208').getAttribute('data-fitment-tone'), 'warning');
    assert.equal(
      (await page.getByTestId('card-fitment-AST-208').innerText()).trim(),
      'Requires confirmation (1 attached group)'
    );
    assert.equal(await page.getByTestId('card-fitment-AST-422').getAttribute('data-fitment-tone'), 'not-compatible');
    assert.equal(
      (await page.getByTestId('card-fitment-AST-422').innerText()).trim(),
      'Not compatible on-vehicle (1 attached group — depot unit)'
    );

    // Add AST-104, AST-208, AST-422 to quote
    await page.getByTestId('add-to-quote-AST-104').click();
    await page.getByLabel('Close quote drawer').click();
    await page.getByTestId('add-to-quote-AST-208').click();
    await page.getByLabel('Close quote drawer').click();
    await page.getByTestId('add-to-quote-AST-422').click();
    await page.getByLabel('Close quote drawer').click();

    // 3. Check second vehicle group (2025 Ford Transit 350) -> card updates before attach, reverts on clear, then merges on attach
    await page.selectOption('#fitment-year', '2025');
    await page.selectOption('#fitment-make', 'Ford');
    await page.selectOption('#fitment-model', 'Transit 350');
    await page.selectOption('#fitment-class', 'Cargo Van');
    await page.locator('#fitment button[type="submit"]').click();
    assert.equal(await page.getByTestId('card-fitment-AST-104').getAttribute('data-fitment-tone'), 'mixed');
    assert.match(
      (await page.getByTestId('card-fitment-AST-104').innerText()).trim(),
      /Mixed vehicle status \(1 verified, 1 requires confirmation incl\. checked\)/
    );

    // Changing a dropdown while 1 group is attached reverts card back to 1 attached group immediately
    await page.selectOption('#fitment-model', 'E-Transit');
    assert.equal(await page.getByTestId('card-fitment-AST-104').getAttribute('data-fitment-tone'), 'verified');
    assert.equal((await page.getByTestId('card-fitment-AST-104').innerText()).trim(), 'Verified (1 attached group)');

    // Re-check 2025 Ford Transit 350 and attach
    await page.selectOption('#fitment-model', 'Transit 350');
    await page.locator('#fitment button[type="submit"]').click();
    await page.locator('#fitment').getByRole('button', { name: /Attach vehicle to quote/i }).click();

    await assertMixedCardAndDrawerConsistency(page);

    // 4. Hard reload and re-verify card + drawer fitment consistency
    await page.reload({ waitUntil: 'networkidle' });
    await assertMixedCardAndDrawerConsistency(page);

    // 5. Switch to NorthLink -> VoltDepot -> return to Astrateq, then verify card + drawer fitment consistency
    await page.getByTestId('switch-store-northlink').click();
    await page.waitForSelector('[data-testid="product-card-NLT-415"]');
    await page.getByTestId('switch-store-voltdepot').click();
    await page.waitForSelector('[data-testid="product-card-VDS-110"]');
    await page.getByTestId('switch-store-astrateq').click();
    await page.waitForSelector('[data-testid="product-card-AST-104"]');
    await assertMixedCardAndDrawerConsistency(page);

    // 6. Check mobile width 360px overflow safety with mixed card wording
    await page.setViewportSize({ width: 360, height: 800 });
    const hasOverflow360 = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    assert.equal(hasOverflow360, false, 'Mixed product card fitment text must not overflow at 360px');

    // 7. Set powerSource to "I don't know" on Rivian group -> both card and drawer agree on Requires confirmation
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByTestId('header-quote-list-btn').click();
    await page.getByTestId('power-source-select-0').selectOption("I don't know");
    await page.getByLabel('Close quote drawer').click();

    assert.equal(await page.getByTestId('card-fitment-AST-104').getAttribute('data-fitment-tone'), 'warning');
    assert.equal(
      (await page.getByTestId('card-fitment-AST-104').innerText()).trim(),
      'Requires confirmation (all 2 attached groups)'
    );

    await page.reload({ waitUntil: 'networkidle' });
    assert.equal(await page.getByTestId('card-fitment-AST-104').getAttribute('data-fitment-tone'), 'warning');
    assert.equal(
      (await page.getByTestId('card-fitment-AST-104').innerText()).trim(),
      'Requires confirmation (all 2 attached groups)'
    );

    console.log('ALL PRODUCT-CARD FITMENT CONSISTENCY CHECKS PASSED');
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
