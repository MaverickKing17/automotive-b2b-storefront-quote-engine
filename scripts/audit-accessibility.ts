import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire('/usr/local/share/bun-global/node_modules/playwright/package.json');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = require('playwright') as { chromium: { launch: (opts: { headless: boolean }) => Promise<any> } };

const BASE_URL = 'http://127.0.0.1:3000';
const STORES = ['astrateq', 'northlink', 'voltdepot', 'truenorth'] as const;

type AuditReport = {
  h1Count: number;
  headingSkips: string[];
  duplicateIds: string[];
  navLabels: string[];
  duplicateNavLabels: string[];
  missingAccessibleNames: Array<{ tag: string; testId: string | null; text: string; html: string }>;
  missingAltImages: string[];
  contrastFailures: Array<{
    tag: string;
    text: string;
    ratio: number;
    required: number;
    fg: string;
    bg: string;
    fontSize: string;
    context: string;
  }>;
  smallTapTargets: Array<{
    tag: string;
    label: string;
    width: number;
    height: number;
    inlineLink: boolean;
  }>;
};

const IN_PAGE_AUDIT_EXPR = `(() => {
  const isVisible = (el) => {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return false;
    return true;
  };

  const headings = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6')).filter(isVisible);
  let h1Count = 0;
  const headingSkips = [];
  let prevLevel = 0;
  for (const h of headings) {
    const level = Number(h.tagName.slice(1));
    if (level === 1) h1Count++;
    if (prevLevel > 0 && level > prevLevel + 1) {
      headingSkips.push('Skipped h' + prevLevel + ' -> h' + level + ' ("' + (h.textContent || '').trim().slice(0, 50) + '")');
    }
    prevLevel = level;
  }

  const idCounts = new Map();
  document.querySelectorAll('[id]').forEach((el) => {
    if (!el.id) return;
    idCounts.set(el.id, (idCounts.get(el.id) || 0) + 1);
  });
  const duplicateIds = Array.from(idCounts.entries())
    .filter((pair) => pair[1] > 1)
    .map((pair) => pair[0] + ' (' + pair[1] + ')');

  const navLabels = Array.from(document.querySelectorAll('nav')).map(
    (nav) => nav.getAttribute('aria-label') || nav.getAttribute('aria-labelledby') || '(unlabeled)'
  );
  const navCounts = new Map();
  navLabels.forEach((l) => navCounts.set(l, (navCounts.get(l) || 0) + 1));
  const duplicateNavLabels = Array.from(navCounts.entries())
    .filter((pair) => pair[1] > 1)
    .map((pair) => pair[0]);

  const missingAccessibleNames = [];
  const interactive = Array.from(
    document.querySelectorAll('button, a[href], input, select, textarea, [role="tab"]')
  ).filter(isVisible);

  for (const el of interactive) {
    const tag = el.tagName.toLowerCase();
    let name = (el.getAttribute('aria-label') || '').trim();
    const labelledBy = el.getAttribute('aria-labelledby');
    if (!name && labelledBy) {
      name = labelledBy
        .split(/\\s+/)
        .map((id) => (document.getElementById(id) && document.getElementById(id).textContent) || '')
        .join(' ')
        .trim();
    }
    if (!name && (tag === 'input' || tag === 'select' || tag === 'textarea')) {
      const id = el.getAttribute('id');
      if (id) {
        const lbl = document.querySelector('label[for="' + CSS.escape(id) + '"]');
        if (lbl) name = (lbl.textContent || '').trim();
      }
      if (!name) {
        const parentLbl = el.closest('label');
        if (parentLbl) name = (parentLbl.textContent || '').trim();
      }
    } else if (!name) {
      name = (el.textContent || '').trim();
      if (!name && el.getAttribute('title')) name = el.getAttribute('title').trim();
    }
    if (!name) {
      missingAccessibleNames.push({
        tag,
        testId: el.getAttribute('data-testid'),
        text: (el.textContent || '').trim(),
        html: el.outerHTML.slice(0, 120),
      });
    }
  }

  const missingAltImages = [];
  Array.from(document.querySelectorAll('img')).forEach((img) => {
    if (!isVisible(img)) return;
    if (!img.hasAttribute('alt')) {
      missingAltImages.push(img.src);
    }
  });

  const parseCssColor = (str) => {
    const m = str.match(/rgba?\\(\\s*([\\d.]+)\\s*,\\s*([\\d.]+)\\s*,\\s*([\\d.]+)(?:\\s*,\\s*([\\d.]+))?\\s*\\)/);
    if (!m) return null;
    return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
  };

  const composite = (fg, bg) => {
    const a = fg[3];
    return [
      fg[0] * a + bg[0] * (1 - a),
      fg[1] * a + bg[1] * (1 - a),
      fg[2] * a + bg[2] * (1 - a),
    ];
  };

  const effectiveBg = (el) => {
    const chain = [];
    let cur = el;
    while (cur) {
      chain.unshift(cur);
      cur = cur.parentElement;
    }
    let rgb = [23, 26, 29];
    for (const node of chain) {
      const parsed = parseCssColor(window.getComputedStyle(node).backgroundColor);
      if (parsed && parsed[3] > 0) {
        rgb = composite(parsed, rgb);
      }
    }
    return rgb;
  };

  const relLuminance = (arr) => {
    const toLin = (c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * toLin(arr[0]) + 0.7152 * toLin(arr[1]) + 0.0722 * toLin(arr[2]);
  };

  const contrastRatio = (a, b) => {
    const l1 = relLuminance(a);
    const l2 = relLuminance(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };

  const contrastFailures = [];
  const seenContrastKeys = new Set();
  const allEls = Array.from(document.querySelectorAll('*')).filter(isVisible);

  for (const el of allEls) {
    const directText = Array.from(el.childNodes)
      .filter((n) => n.nodeType === Node.TEXT_NODE)
      .map((n) => (n.textContent || '').trim())
      .join(' ')
      .trim();
    if (!directText) continue;
    if (el.classList.contains('sr-only')) continue;

    const cs = window.getComputedStyle(el);
    const fgParsed = parseCssColor(cs.color);
    if (!fgParsed) continue;
    const bg = effectiveBg(el);
    const fg = composite(fgParsed, bg);
    const ratio = contrastRatio(fg, bg);

    const fontPx = parseFloat(cs.fontSize) || 16;
    const weight = parseInt(cs.fontWeight, 10) || 400;
    const isLarge = fontPx >= 24 || (fontPx >= 18.66 && weight >= 700);
    const required = isLarge ? 3.0 : 4.5;

    if (ratio < required) {
      const key = el.tagName + '|' + cs.color + '|' + bg.map((v) => Math.round(v)).join(',') + '|' + directText.slice(0, 35);
      if (seenContrastKeys.has(key)) continue;
      seenContrastKeys.add(key);
      const dlg = el.closest('[role="dialog"]');
      const sec = el.closest('section');
      const lm = el.closest('header,footer,nav');
      contrastFailures.push({
        tag: el.tagName.toLowerCase(),
        text: directText.slice(0, 60),
        ratio: Math.round(ratio * 100) / 100,
        required,
        fg: 'rgb(' + Math.round(fg[0]) + ',' + Math.round(fg[1]) + ',' + Math.round(fg[2]) + ')',
        bg: 'rgb(' + Math.round(bg[0]) + ',' + Math.round(bg[1]) + ',' + Math.round(bg[2]) + ')',
        fontSize: fontPx + 'px/' + weight,
        context: (dlg && (dlg.getAttribute('aria-label') || dlg.getAttribute('aria-labelledby'))) || (sec && sec.id) || (lm && lm.tagName.toLowerCase()) || 'page',
      });
    }
  }

  const smallTapTargets = [];
  for (const el of interactive) {
    if (el.classList.contains('sr-only')) continue;
    const rect = el.getBoundingClientRect();
    const cs = window.getComputedStyle(el);
    const isInlineLink = el.tagName === 'A' && cs.display === 'inline';
    const label = (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().replace(/\\s+/g, ' ').slice(0, 40);
    if (rect.height < 36 || rect.width < 36) {
      smallTapTargets.push({
        tag: el.tagName.toLowerCase(),
        label,
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        inlineLink: isInlineLink,
      });
    }
  }

  return {
    h1Count,
    headingSkips,
    duplicateIds,
    navLabels,
    duplicateNavLabels,
    missingAccessibleNames,
    missingAltImages,
    contrastFailures,
    smallTapTargets,
  };
})()`;

async function run() {
  const browser = await chromium.launch({ headless: true });

  try {
    for (const store of STORES) {
      for (const vp of [
        { name: 'desktop-1280', width: 1280, height: 800 },
        { name: 'mobile-390', width: 390, height: 844 },
      ]) {
        const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
        const page = await context.newPage();

        // Intercept /api/rfq so we can also audit Step 3 & Confirmation without polluting data/rfq-submissions.json
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await page.route('**/api/rfq', async (route: any) => {
          const reqBody = route.request().postDataJSON() as Record<string, unknown>;
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ok: true,
              quoteId: `RFQ-A11Y-${store.toUpperCase()}`,
              persistedAt: '2026-12-05T15:30:00.000Z',
              routingMode: 'demo',
              supplierPilotReady: false,
              emailDelivery: { configured: true, attempted: true, delivered: true },
              record: { payload: reqBody },
            }),
          });
        });

        await page.goto(`${BASE_URL}/?store=${store}`, { waitUntil: 'networkidle' });

        const baseReport = (await page.evaluate(IN_PAGE_AUDIT_EXPR)) as AuditReport;
        assert.equal(baseReport.h1Count, 1, `${store} ${vp.name}: expected 1 H1`);
        assert.equal(baseReport.headingSkips.length, 0, `${store} ${vp.name}: heading skips: ${baseReport.headingSkips.join('; ')}`);
        assert.equal(baseReport.duplicateIds.length, 0, `${store} ${vp.name}: duplicate IDs: ${baseReport.duplicateIds.join(', ')}`);
        assert.equal(baseReport.duplicateNavLabels.length, 0, `${store} ${vp.name}: duplicate nav labels: ${baseReport.duplicateNavLabels.join(', ')}`);
        assert.equal(baseReport.missingAccessibleNames.length, 0, `${store} ${vp.name}: missing accessible names: ${JSON.stringify(baseReport.missingAccessibleNames)}`);
        assert.equal(baseReport.missingAltImages.length, 0, `${store} ${vp.name}: missing alt images: ${baseReport.missingAltImages.join(', ')}`);
        assert.equal(baseReport.contrastFailures.length, 0, `${store} ${vp.name}: contrast failures: ${JSON.stringify(baseReport.contrastFailures)}`);
        assert.equal(baseReport.smallTapTargets.length, 0, `${store} ${vp.name}: small tap targets <36px: ${JSON.stringify(baseReport.smallTapTargets)}`);

        if (vp.name === 'desktop-1280') {
          // 1. Test :focus-visible outline
          await page.keyboard.press('Tab');
          const skipFocused = await page.evaluate(() => {
            const el = document.activeElement as HTMLElement | null;
            const cs = el ? window.getComputedStyle(el) : null;
            return {
              text: (el?.textContent || '').trim(),
              outlineStyle: cs?.outlineStyle,
              outlineWidth: cs?.outlineWidth,
            };
          });
          assert.equal(skipFocused.text, 'Skip to main content');
          assert.notEqual(skipFocused.outlineStyle, 'none', `${store}: skip link should have visible focus outline`);

          // 2. Test HardwareCatalog tablist arrow-key navigation
          const firstTab = page.locator('[role="tab"]').first();
          await firstTab.focus();
          await page.keyboard.press('ArrowRight');
          const secondTabState = await page.evaluate(() => ({
            text: (document.activeElement?.textContent || '').trim(),
            selected: document.activeElement?.getAttribute('aria-selected'),
          }));
          assert.equal(secondTabState.selected, 'true', `${store}: ArrowRight should move focus & select next category tab`);
          await page.keyboard.press('Home');
          const homeTabState = await page.evaluate(() => ({
            text: (document.activeElement?.textContent || '').trim(),
            selected: document.activeElement?.getAttribute('aria-selected'),
          }));
          assert.equal(homeTabState.text, 'All Hardware', `${store}: Home should return to All Hardware tab`);

          // 3. Test ProductSpecsModal focus trap & Escape restore
          const specsBtn = page.getByRole('button', { name: 'View specs & tiers' }).first();
          await specsBtn.focus();
          await specsBtn.click();
          const specsDialog = page.locator('[aria-labelledby="specs-modal-title"]');
          await specsDialog.waitFor({ state: 'visible' });
          const specsAudit = (await page.evaluate(IN_PAGE_AUDIT_EXPR)) as AuditReport;
          assert.equal(specsAudit.contrastFailures.length, 0, `${store}: Specs modal contrast failures: ${JSON.stringify(specsAudit.contrastFailures)}`);
          assert.equal(specsAudit.smallTapTargets.length, 0, `${store}: Specs modal small tap targets: ${JSON.stringify(specsAudit.smallTapTargets)}`);
          await page.keyboard.press('Shift+Tab');
          const specsTrapCheck = await page.evaluate(() => Boolean(document.activeElement?.closest('[aria-labelledby="specs-modal-title"]')));
          assert.equal(specsTrapCheck, true, `${store}: Shift+Tab should stay trapped inside Specs modal`);
          await page.keyboard.press('Escape');
          await specsDialog.waitFor({ state: 'hidden' });
          const restoredToSpecsBtn = await page.evaluate(() => (document.activeElement?.textContent || '').includes('View specs & tiers'));
          assert.equal(restoredToSpecsBtn, true, `${store}: Escape from Specs modal should restore focus to trigger`);

          // 4. Test QuoteDrawer across Steps 1 -> 2 -> 3 -> Confirmation, plus stacked PolicyModal Escape isolation
          await page.locator('[data-testid^="add-to-quote-"]').first().click();
          const drawer = page.getByTestId('quote-drawer');
          await drawer.waitFor({ state: 'visible' });

          // Focus trap inside Step 1 (Shift+Tab + complete forward Tab wrap)
          const initialFocusLabel = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') || '');
          assert.equal(initialFocusLabel, 'Close quote drawer', `${store}: QuoteDrawer should open with focus on Close button`);
          await page.keyboard.press('Shift+Tab');
          const step1Trap = await page.evaluate(() => Boolean(document.activeElement?.closest('[data-testid="quote-drawer"]')));
          assert.equal(step1Trap, true, `${store}: Shift+Tab must remain trapped inside QuoteDrawer`);
          await page.keyboard.press('Tab');
          const wrappedBackToClose = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') || '');
          assert.equal(wrappedBackToClose, 'Close quote drawer', `${store}: Forward Tab from last drawer element must wrap to Close button`);
          for (let stepIdx = 0; stepIdx < 25; stepIdx++) {
            await page.keyboard.press('Tab');
            const insideDrawer = await page.evaluate(() => Boolean(document.activeElement?.closest('[data-testid="quote-drawer"]')));
            assert.equal(insideDrawer, true, `${store}: Forward Tab step ${stepIdx + 1} escaped QuoteDrawer`);
          }
          const drawerStep1Audit = (await page.evaluate(IN_PAGE_AUDIT_EXPR)) as AuditReport;
          assert.equal(drawerStep1Audit.contrastFailures.length, 0, `${store}: Drawer Step 1 contrast failures: ${JSON.stringify(drawerStep1Audit.contrastFailures)}`);
          assert.equal(drawerStep1Audit.smallTapTargets.length, 0, `${store}: Drawer Step 1 small tap targets: ${JSON.stringify(drawerStep1Audit.smallTapTargets)}`);

          await page.getByTestId('step1-continue-btn').click();
          await page.getByTestId('drawer-step-2').waitFor({ state: 'visible' });

          // Trigger Step 2 error announcement & check role="alert" + focus + contrast
          await page.getByTestId('step2-continue-btn').click();
          const step2ErrCheck = await page.evaluate(() => ({
            activeId: document.activeElement?.id,
            ariaInvalid: document.activeElement?.getAttribute('aria-invalid'),
            alertCount: document.querySelectorAll('[data-testid="quote-drawer"] [role="alert"]').length,
          }));
          assert.equal(step2ErrCheck.activeId, 'contact-full-name');
          assert.equal(step2ErrCheck.ariaInvalid, 'true');
          assert.ok(step2ErrCheck.alertCount >= 1);

          const drawerStep2Audit = (await page.evaluate(IN_PAGE_AUDIT_EXPR)) as AuditReport;
          assert.equal(drawerStep2Audit.contrastFailures.length, 0, `${store}: Drawer Step 2 contrast failures: ${JSON.stringify(drawerStep2Audit.contrastFailures)}`);

          await page.fill('#contact-full-name', 'Alex Mercer');
          await page.fill('#contact-company', 'Boreal Fleet Ops');
          await page.fill('#contact-email', 'a.mercer@borealops.ca');
          await page.fill('#contact-phone', '+1 416 555 0199');
          await page.getByTestId('step2-continue-btn').click();
          await page.getByTestId('drawer-step-3').waitFor({ state: 'visible' });

          const drawerStep3Audit = (await page.evaluate(IN_PAGE_AUDIT_EXPR)) as AuditReport;
          assert.equal(drawerStep3Audit.contrastFailures.length, 0, `${store}: Drawer Step 3 contrast failures: ${JSON.stringify(drawerStep3Audit.contrastFailures)}`);
          assert.equal(drawerStep3Audit.smallTapTargets.length, 0, `${store}: Drawer Step 3 small tap targets: ${JSON.stringify(drawerStep3Audit.smallTapTargets)}`);

          // Stacked PolicyModal inside QuoteDrawer
          const firstPolicyBtn = drawer.locator('button', { hasText: /Warranty|Terms|Privacy|Support/i }).first();
          await firstPolicyBtn.focus();
          await firstPolicyBtn.click();
          const policyModal = page.locator('[aria-labelledby="policy-modal-title"]');
          await policyModal.waitFor({ state: 'visible' });

          const policyAudit = (await page.evaluate(IN_PAGE_AUDIT_EXPR)) as AuditReport;
          assert.equal(policyAudit.contrastFailures.length, 0, `${store}: PolicyModal contrast failures: ${JSON.stringify(policyAudit.contrastFailures)}`);

          await page.keyboard.press('Shift+Tab');
          const policyTrap = await page.evaluate(() => Boolean(document.activeElement?.closest('[aria-labelledby="policy-modal-title"]')));
          assert.equal(policyTrap, true, `${store}: PolicyModal must trap Shift+Tab`);

          // Pressing Escape must close ONLY PolicyModal and keep QuoteDrawer open!
          await page.keyboard.press('Escape');
          await policyModal.waitFor({ state: 'hidden' });
          assert.equal(await drawer.isVisible(), true, `${store}: Escape on PolicyModal must NOT close underlying QuoteDrawer`);

          // Submit RFQ and audit confirmation state
          await page.getByTestId('submit-rfq-btn').click();
          await page.getByTestId('rfq-confirmation').waitFor({ state: 'visible' });
          const confAudit = (await page.evaluate(IN_PAGE_AUDIT_EXPR)) as AuditReport;
          assert.equal(confAudit.contrastFailures.length, 0, `${store}: Confirmation contrast failures: ${JSON.stringify(confAudit.contrastFailures)}`);
          assert.equal(confAudit.smallTapTargets.length, 0, `${store}: Confirmation small tap targets: ${JSON.stringify(confAudit.smallTapTargets)}`);

          await page.keyboard.press('Escape');
          await drawer.waitFor({ state: 'hidden' });
        } else {
          // Mobile 390px: Test Header Mobile Drawer Escape close & focus restore + reduced motion
          const menuBtn = page.locator('button[aria-controls="mobile-nav-drawer"]');
          await menuBtn.click();
          await page.locator('#mobile-nav-drawer').waitFor({ state: 'visible' });
          await page.keyboard.press('Escape');
          await page.locator('#mobile-nav-drawer').waitFor({ state: 'hidden' });
          const focusedMenuBtn = await page.evaluate(() => document.activeElement?.getAttribute('aria-controls'));
          assert.equal(focusedMenuBtn, 'mobile-nav-drawer', `${store} mobile: Escape should return focus to menu toggle button`);

          // Reduced-motion check
          await page.emulateMedia({ reducedMotion: 'reduce' });
          const motionCheck = await page.evaluate(() => {
            const htmlCs = window.getComputedStyle(document.documentElement);
            const cardImg = document.querySelector('article img');
            const imgCs = cardImg ? window.getComputedStyle(cardImg) : null;
            return {
              scrollBehavior: htmlCs.scrollBehavior,
              transitionDuration: imgCs?.transitionDuration ?? '0s',
            };
          });
          assert.equal(motionCheck.scrollBehavior, 'auto', `${store}: reduced motion should disable smooth scroll`);
          assert.ok(
            motionCheck.transitionDuration === '0s' || motionCheck.transitionDuration === '0.00001s' || parseFloat(motionCheck.transitionDuration) <= 0.001,
            `${store}: reduced motion should neutralize transitions, got ${motionCheck.transitionDuration}`
          );
        }

        console.log(`PASS: ${store.toUpperCase()} (${vp.name})`);
        await context.close();
      }
    }
    console.log('\nALL ACCESSIBILITY CHECKS PASSED ACROSS ALL 4 STOREFRONTS');
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
