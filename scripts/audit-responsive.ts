import { createRequire } from 'node:module';

const require = createRequire('/usr/local/share/bun-global/node_modules/playwright/package.json');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = require('playwright') as { chromium: { launch: (opts: { headless: boolean }) => Promise<any> } };

const WIDTHS = [
  { width: 1440, height: 900 },
  { width: 1280, height: 800 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
  { width: 360, height: 800 },
] as const;

const URL = 'http://127.0.0.1:3000/';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function auditViewport(browser: any, width: number, height: number) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.route('**/api/rfq', async (route: any) => {
    const reqBody = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        quoteId: 'RFQ-TEST-202612-8841',
        persistedAt: '2026-12-04T17:15:00.000Z',
        routingMode: 'demo',
        supplierPilotReady: false,
        emailDelivery: { configured: false, attempted: false, delivered: true },
        record: { payload: reqBody },
      }),
    });
  });

  await page.goto(URL, { waitUntil: 'networkidle' });

  const defects: string[] = [];
  const evidence: Record<string, unknown> = { viewport: `${width}x${height}` };

  // 1. Page-level horizontal overflow & visible unclipped elements extending past viewport
  const pageCheck = await page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const docScrollW = document.documentElement.scrollWidth;
    const bodyScrollW = document.body.scrollWidth;

    const clippedOverflow: Array<{ tag: string; text: string; left: number; right: number }> = [];
    const all = Array.from(document.querySelectorAll<HTMLElement>('body *'));
    for (const el of all) {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (el.classList.contains('sr-only')) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;

      if (rect.right > vw + 2 || rect.left < -2) {
        let p = el.parentElement;
        let isClippedByAncestor = false;
        while (p && p !== document.body) {
          const ps = window.getComputedStyle(p);
          if (ps.overflowX === 'hidden' || ps.overflowX === 'clip' || ps.overflow === 'hidden') {
            isClippedByAncestor = true;
            break;
          }
          p = p.parentElement;
        }
        if (!isClippedByAncestor) {
          clippedOverflow.push({
            tag: `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}`,
            text: (el.innerText || '').trim().slice(0, 40),
            left: Math.round(rect.left),
            right: Math.round(rect.right),
          });
        }
      }
    }

    const header = document.querySelector<HTMLElement>('header');
    const headerRect = header?.getBoundingClientRect();
    const topNav = document.querySelector<HTMLElement>('nav[aria-label="Independent B2B storefront demonstrations"]');
    const topNavRect = topNav?.getBoundingClientRect();

    return {
      vw,
      vh,
      docScrollW,
      bodyScrollW,
      unclippedOverflowCount: clippedOverflow.length,
      unclippedOverflowSample: clippedOverflow.slice(0, 6),
      headerH: headerRect ? Math.round(headerRect.height) : null,
      headerStickyPct: headerRect ? Math.round((headerRect.height / vh) * 1000) / 10 : null,
      topNavH: topNavRect ? Math.round(topNavRect.height) : null,
    };
  });

  evidence.page = pageCheck;
  if (pageCheck.docScrollW > width) {
    defects.push(`Horizontal page scroll: docScrollW=${pageCheck.docScrollW} > ${width}`);
  }
  if (pageCheck.unclippedOverflowCount > 0) {
    defects.push(`Unclipped overflow elements: ${JSON.stringify(pageCheck.unclippedOverflowSample)}`);
  }

  // 2. Section-by-section audit (no inner helper functions so tsx __name never triggers)
  const sectionCheck = await page.evaluate(() => {
    const vw = window.innerWidth;
    const issues: string[] = [];
    const boxes: Record<string, { w: number; h: number; scrollW: number; clientW: number } | null> = {};

    const targets: Array<[string, string, string]> = [
      ['header', 'Header', 'header'],
      ['#top', 'Hero', 'hero'],
      ['#categories', 'Categories', 'categories'],
      ['#hardware', 'HardwareCatalog', 'hardware'],
      ['#process', 'ProcessSection', 'process'],
      ['#spec-assist', 'SpecAssist', 'specAssist'],
      ['#policies', 'Policies', 'policies'],
      ['footer', 'Footer', 'footer'],
    ];

    for (const [selector, label, key] of targets) {
      const el = document.querySelector<HTMLElement>(selector);
      if (!el) {
        issues.push(`Missing section: ${label}`);
        boxes[key] = null;
        continue;
      }
      const r = el.getBoundingClientRect();
      if (el.scrollWidth > el.clientWidth + 2) {
        issues.push(`${label} internal horizontal overflow (${el.scrollWidth} > ${el.clientWidth})`);
      }
      if (r.right > vw + 2) {
        issues.push(`${label} overflows viewport right (${Math.round(r.right)} > ${vw})`);
      }
      boxes[key] = {
        w: Math.round(r.width),
        h: Math.round(r.height),
        scrollW: el.scrollWidth,
        clientW: el.clientWidth,
      };
    }

    // Hero vs Fitment overlap & tablet width balance
    const h1 = document.querySelector<HTMLElement>('h1');
    const fitment = document.querySelector<HTMLElement>('#fitment');
    const h1Col = h1?.parentElement?.getBoundingClientRect();
    const fitRect = fitment?.getBoundingClientRect();
    if (h1Col && fitRect) {
      const xOv = Math.min(h1Col.right, fitRect.right) - Math.max(h1Col.left, fitRect.left);
      const yOv = Math.min(h1Col.bottom, fitRect.bottom) - Math.max(h1Col.top, fitRect.top);
      if (xOv > 2 && yOv > 2) {
        issues.push(`Hero column overlaps FitmentFinder (${Math.round(xOv)}x${Math.round(yOv)})`);
      }
      if (vw >= 700 && vw < 1024 && fitRect.width < 360) {
        issues.push(
          `FitmentFinder cramped on ${vw}px tablet (width=${Math.round(fitRect.width)}px vs heroCol=${Math.round(h1Col.width)}px)`
        );
      }
    }

    // Feature strip check
    const featureStrip = Array.from(document.querySelectorAll<HTMLElement>('#top .grid > div'));
    for (const item of featureStrip) {
      const r = item.getBoundingClientRect();
      if (item.scrollWidth > item.clientWidth + 2 || r.right > vw + 2) {
        issues.push(`Feature strip item overflow: ${item.innerText.slice(0, 30)}`);
      }
    }

    // Catalogue cards: specs, buttons
    const cards = Array.from(document.querySelectorAll<HTMLElement>('#hardware article'));
    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];
      if (card.scrollWidth > card.clientWidth + 2) {
        issues.push(`Card ${i} scrollW=${card.scrollWidth} > clientW=${card.clientWidth}`);
      }
      const dds = Array.from(card.querySelectorAll<HTMLElement>('dd'));
      for (const dd of dds) {
        if (dd.scrollWidth > dd.clientWidth + 2) {
          issues.push(`Card ${i} dd "${dd.textContent?.trim()}" clipped (${dd.scrollWidth} > ${dd.clientWidth})`);
        }
      }
    }

    // Spec Assist transcript
    const specLog = document.querySelector<HTMLElement>('[data-testid="spec-assist-transcript"]');
    if (specLog && specLog.scrollWidth > specLog.clientWidth + 2) {
      issues.push(`Spec Assist transcript scrollW=${specLog.scrollWidth} > clientW=${specLog.clientWidth}`);
    }

    // Policies cards & dd
    const policyDds = Array.from(document.querySelectorAll<HTMLElement>('#policies dd'));
    for (const dd of policyDds) {
      if (dd.scrollWidth > dd.clientWidth + 2) {
        issues.push(`Policy dd clipped: "${dd.textContent?.slice(0, 30)}" (${dd.scrollWidth} > ${dd.clientWidth})`);
      }
    }

    // Policies "Required before pilot" sub-header check
    const checklistHeader = Array.from(document.querySelectorAll<HTMLElement>('#policies span')).find((s) =>
      s.textContent?.includes('Required before pilot')
    );
    const parentText = checklistHeader?.parentElement;
    if (checklistHeader && checklistHeader.nextElementSibling) {
      const a = checklistHeader.getBoundingClientRect();
      const b = checklistHeader.nextElementSibling.getBoundingClientRect();
      if (b.top > a.bottom - 2 && b.left > a.left + 4) {
        issues.push(`Policies checklist sub-label hanging indent on wrap (${Math.round(b.left)} > ${Math.round(a.left)})`);
      }
    }
    if (parentText && parentText.scrollWidth > parentText.clientWidth + 2) {
      issues.push('Policies checklist header overflow');
    }

    return {
      issues,
      fitmentW: fitRect ? Math.round(fitRect.width) : null,
      heroColW: h1Col ? Math.round(h1Col.width) : null,
      boxes,
    };
  });

  evidence.sections = {
    fitmentW: sectionCheck.fitmentW,
    heroColW: sectionCheck.heroColW,
    ...sectionCheck.boxes,
  };
  defects.push(...sectionCheck.issues);

  // 3. Test Category filter click & Spec Assist interaction & Modals
  await page.locator('#categories button').first().click();
  await page.locator('#categories button', { hasText: /View All Categories|Show All/i }).click();

  await page.fill('#spec-assist-input', 'AST-204 CANbus power and 12V/24V compatibility across Ford Transit');
  await page.locator('#spec-assist button[type="submit"]').click();
  const specPostCheck = await page.evaluate(() => {
    const spec = document.querySelector<HTMLElement>('#spec-assist');
    const log = document.querySelector<HTMLElement>('[data-testid="spec-assist-transcript"]');
    return {
      specScrollW: spec?.scrollWidth ?? 0,
      specClientW: spec?.clientWidth ?? 0,
      logScrollW: log?.scrollWidth ?? 0,
      logClientW: log?.clientWidth ?? 0,
    };
  });
  if (specPostCheck.specScrollW > specPostCheck.specClientW + 2 || specPostCheck.logScrollW > specPostCheck.logClientW + 2) {
    defects.push(`Spec Assist post-submit overflow: ${JSON.stringify(specPostCheck)}`);
  }

  // Test ProductSpecsModal & PolicyModal fit, scrollability & controls at this viewport
  await page.locator('#hardware button', { hasText: /View specs & tiers/i }).first().click();
  await page.waitForSelector('[role="dialog"]');
  const specsModalCheck = await page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const dlg = document.querySelector<HTMLElement>('[role="dialog"] > div');
    const closeBtn = document.querySelector<HTMLElement>('[aria-label="Close specifications dialog"]');
    const r = dlg?.getBoundingClientRect();
    const cr = closeBtn?.getBoundingClientRect();

    let afterScroll = 0;
    const beforeScroll = dlg ? dlg.scrollTop : 0;
    if (dlg) {
      dlg.scrollTop = dlg.scrollHeight;
      afterScroll = dlg.scrollTop;
    }

    const footerBtns = Array.from(dlg?.querySelectorAll<HTMLElement>('button') ?? []);
    const actionBtn = footerBtns.find((b) => b.textContent?.includes('Request a Quote'));
    const ar = actionBtn?.getBoundingClientRect();
    const smallBtns = footerBtns
      .filter((b) => {
        const br = b.getBoundingClientRect();
        return br.height > 0 && (br.height < 34 || br.width < 34);
      })
      .map((b) => `${b.textContent?.trim()}:${Math.round(b.getBoundingClientRect().width)}x${Math.round(b.getBoundingClientRect().height)}`);

    if (dlg) dlg.scrollTop = 0;

    return {
      dlgRight: r ? Math.round(r.right) : null,
      dlgBottom: r ? Math.round(r.bottom) : null,
      vw,
      vh,
      scrollW: dlg?.scrollWidth ?? 0,
      clientW: dlg?.clientWidth ?? 0,
      scrollH: dlg?.scrollHeight ?? 0,
      clientH: dlg?.clientHeight ?? 0,
      canScroll: dlg ? (dlg.scrollHeight <= dlg.clientHeight || afterScroll > beforeScroll) : false,
      closeReachable: cr ? cr.top >= 0 && cr.right <= vw + 1 && cr.bottom <= vh + 1 : false,
      actionReachableAfterScroll: ar ? ar.top >= 0 && ar.right <= vw + 1 && ar.bottom <= vh + 1 : false,
      smallBtns,
    };
  });
  if (
    specsModalCheck.scrollW > specsModalCheck.clientW + 2 ||
    (specsModalCheck.dlgRight ?? 0) > width + 2 ||
    !specsModalCheck.canScroll ||
    !specsModalCheck.closeReachable ||
    !specsModalCheck.actionReachableAfterScroll ||
    specsModalCheck.smallBtns.length > 0
  ) {
    defects.push(`Specs modal responsive defect: ${JSON.stringify(specsModalCheck)}`);
  }
  await page.locator('[aria-label="Close specifications dialog"]').click();

  await page.locator('#policies button', { hasText: /View sample structure/i }).first().click();
  await page.waitForSelector('[role="dialog"]');
  const policyModalCheck = await page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const dlg = document.querySelector<HTMLElement>('[role="dialog"] > div');
    const body = dlg?.querySelector<HTMLElement>('.overflow-y-auto');
    const closeBtn = document.querySelector<HTMLElement>('[aria-label="Close policy dialog"]');
    const footerCloseBtn = Array.from(dlg?.querySelectorAll<HTMLElement>('button') ?? []).find(
      (b) => b.textContent?.trim() === 'Close'
    );
    const r = dlg?.getBoundingClientRect();
    const cr = closeBtn?.getBoundingClientRect();
    const fcr = footerCloseBtn?.getBoundingClientRect();
    const beforeScroll = body ? body.scrollTop : 0;
    if (body) body.scrollTop = body.scrollHeight;
    const afterScroll = body ? body.scrollTop : 0;
    if (body) body.scrollTop = 0;

    return {
      dlgRight: r ? Math.round(r.right) : null,
      dlgBottom: r ? Math.round(r.bottom) : null,
      vw,
      vh,
      scrollW: dlg?.scrollWidth ?? 0,
      clientW: dlg?.clientWidth ?? 0,
      canScroll: body ? (body.scrollHeight <= body.clientHeight || afterScroll > beforeScroll) : false,
      closeReachable: cr ? cr.top >= 0 && cr.right <= vw + 1 && cr.bottom <= vh + 1 : false,
      footerCloseReachable: fcr ? fcr.top >= 0 && fcr.right <= vw + 1 && fcr.bottom <= vh + 1 : false,
    };
  });
  if (
    policyModalCheck.scrollW > policyModalCheck.clientW + 2 ||
    (policyModalCheck.dlgRight ?? 0) > width + 2 ||
    (policyModalCheck.dlgBottom ?? 0) > height + 2 ||
    !policyModalCheck.canScroll ||
    !policyModalCheck.closeReachable ||
    !policyModalCheck.footerCloseReachable
  ) {
    defects.push(`Policy modal responsive defect: ${JSON.stringify(policyModalCheck)}`);
  }
  await page.locator('[aria-label="Close policy dialog"]').click();

  // 4. Test FitmentFinder + Open RFQ Drawer with realistic long email & qty 50 (formal quote tier)
  await page.selectOption('#fitment-year', '2025');
  await page.selectOption('#fitment-make', 'Rivian');
  await page.selectOption('#fitment-model', 'EDV 700');
  await page.selectOption('#fitment-class', 'Commercial EV');
  await page.locator('#fitment button[type="submit"]').click();
  await page.waitForSelector('[data-testid="fitment-result-panel"]');
  await page.locator('#fitment').getByRole('button', { name: /Attach vehicle to quote/i }).click();

  await page.locator('[data-testid="add-to-quote-AST-104"]').click();
  await page.waitForSelector('[data-testid="quote-drawer"]');

  // Exercise qty buttons (+ / - / qty=0 invalid banner / input=50) & manual vehicle toggle
  await page.locator('[aria-label^="Increase quantity"]').first().click();
  const qtyAfterPlus = await page.locator('[data-testid="qty-input-AST-104"]').inputValue();
  await page.locator('[aria-label^="Decrease quantity"]').first().click();
  const qtyAfterMinus = await page.locator('[data-testid="qty-input-AST-104"]').inputValue();
  await page.locator('[data-testid="qty-input-AST-104"]').fill('0');
  const invalidQtyAlertVisible = await page.locator('[data-testid="line-qty-error-AST-104"]').isVisible();
  await page.locator('[data-testid="qty-input-AST-104"]').fill('50');
  await page.locator('[data-testid="toggle-manual-vehicle-btn"]').click();
  await page.waitForSelector('[data-testid="manual-vehicle-form"]');

  const drawerStep1Check = await page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const issues: string[] = [];

    const drawer = document.querySelector<HTMLElement>('[data-testid="quote-drawer"]');
    const panel = drawer?.firstElementChild as HTMLElement | null;
    const body = panel?.querySelector<HTMLElement>('.overflow-y-auto');
    const footer = panel?.lastElementChild as HTMLElement | null;
    const footerRect = footer?.getBoundingClientRect();

    // Step strip truncation check
    const stepTitles = Array.from(panel?.querySelectorAll<HTMLElement>('.grid.grid-cols-3 button > div:nth-child(2)') ?? []);
    const truncatedSteps = stepTitles
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => `${el.textContent?.trim()} (scrollW=${el.scrollWidth}>clientW=${el.clientWidth})`);
    if (truncatedSteps.length > 0) {
      issues.push(`Drawer step strip truncated: ${truncatedSteps.join('; ')}`);
    }

    // Check interactive controls inside Step 1 for minimum size
    const step1Controls = Array.from(
      panel?.querySelectorAll<HTMLElement>('button, input, select, textarea') ?? []
    );
    const smallStep1Controls: string[] = [];
    for (const el of step1Controls) {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (el.closest('.hidden')) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.height < 34 || r.width < 34) {
        smallStep1Controls.push(
          `${el.tagName.toLowerCase()}(${(el.getAttribute('aria-label') || el.textContent || el.id || '').trim().slice(0, 24)}:${Math.round(r.width)}x${Math.round(r.height)})`
        );
      }
    }
    if (smallStep1Controls.length > 0) {
      issues.push(`Drawer Step 1 small controls (<34px): ${smallStep1Controls.slice(0, 6).join(', ')}`);
    }

    const squishedStep1Svgs = Array.from(panel?.querySelectorAll<SVGElement>('svg') ?? [])
      .filter((s) => {
        const r = s.getBoundingClientRect();
        return r.width > 0 && r.width < 11;
      })
      .map((s) => `${Math.round(s.getBoundingClientRect().width)}px`);
    if (squishedStep1Svgs.length > 0) {
      issues.push(`Drawer Step 1 squished SVG icons: ${squishedStep1Svgs.join(', ')}`);
    }

    // Check section headers inside Step 1 (Hardware Line Items / Vehicle Groups)
    const step1 = panel?.querySelector<HTMLElement>('[data-testid="drawer-step-1"]');
    if (step1) {
      const manualToggleBtn = step1.querySelector<HTMLElement>('[data-testid="toggle-manual-vehicle-btn"]');
      if (manualToggleBtn && manualToggleBtn.getBoundingClientRect().height > 44) {
        issues.push(`Drawer Step 1 toggle manual button wrapped onto 2+ lines (h=${Math.round(manualToggleBtn.getBoundingClientRect().height)})`);
      }
    }

    // Check scrollability & whether footer covers bottom field (#deploy-equipment-notes) when scrolled to bottom
    const beforeScroll = body ? body.scrollTop : 0;
    if (body) body.scrollTop = body.scrollHeight;
    const afterScroll = body ? body.scrollTop : 0;

    const notesEl = document.getElementById('deploy-equipment-notes');
    const notesRect = notesEl?.getBoundingClientRect();
    if (notesRect && footerRect && notesRect.bottom > footerRect.top + 1) {
      issues.push(
        `Drawer Step 1 bottom notes field covered by footer (${Math.round(notesRect.bottom)} > ${Math.round(footerRect.top)})`
      );
    }

    if (body) body.scrollTop = 0;

    if (body && body.scrollHeight > body.clientHeight && afterScroll <= beforeScroll) {
      issues.push('Drawer Step 1 body did not scroll');
    }
    if (body && body.scrollWidth > body.clientWidth + 2) {
      issues.push(`Drawer Step 1 horizontal overflow (scrollW=${body.scrollWidth} > clientW=${body.clientWidth})`);
    }

    const continueBtn = panel?.querySelector<HTMLElement>('[data-testid="step1-continue-btn"]');
    const continueRect = continueBtn?.getBoundingClientRect();
    const continueReachable = continueRect
      ? continueRect.bottom <= vh + 1 && continueRect.right <= vw + 1 && continueRect.left >= 0 && continueRect.top >= 0
      : false;
    if (!continueReachable) {
      issues.push(`Drawer Step 1 Continue button outside viewport: ${JSON.stringify(continueRect)}`);
    }

    return {
      issues,
      scrollH: body?.scrollHeight ?? 0,
      clientH: body?.clientHeight ?? 0,
      scrollDelta: Math.round(afterScroll - beforeScroll),
      scrollW: body?.scrollWidth ?? 0,
      clientW: body?.clientWidth ?? 0,
      continueRect: continueRect
        ? { top: Math.round(continueRect.top), bottom: Math.round(continueRect.bottom), right: Math.round(continueRect.right) }
        : null,
    };
  });
  if (!invalidQtyAlertVisible) {
    defects.push('Drawer Step 1 invalid quantity (0) error alert not visible');
  }
  defects.push(...drawerStep1Check.issues);

  // Fill manual vehicle + edit existing vehicle group count + complete vehicle groups & advance to Step 2
  await page.locator('[data-testid="group-count-input-0"]').fill('4');
  await page.selectOption('[data-testid="manual-year-select"]', '2024');
  await page.selectOption('[data-testid="manual-make-select"]', 'Ford');
  await page.selectOption('[data-testid="manual-model-select"]', 'Transit 350');
  await page.selectOption('[data-testid="manual-class-select"]', 'Cargo Van');
  await page.fill('[data-testid="manual-qty-input"]', '3');
  await page.locator('[data-testid="manual-add-submit-btn"]').click();

  await page.locator('[data-testid="power-source-select-0"]').selectOption('EV Port');
  await page.locator('[data-testid="power-source-select-1"]').selectOption('OBD-II');
  await page.locator('[data-testid="step1-continue-btn"]').click();
  await page.waitForSelector('[data-testid="drawer-step-2"]');

  // Fill long realistic contact info + optional province/notes & verify EVERY contact field is reachable & non-occluded
  const contactFieldIds = [
    'contact-full-name',
    'contact-company',
    'contact-email',
    'contact-phone',
    'contact-region',
    'contact-project-notes',
  ];
  await page.fill('#contact-full-name', 'Jordan Alvarez-Montgomery');
  await page.fill('#contact-company', 'Northern Corridor Fleet & Logistics Operations Ltd.');
  await page.fill('#contact-email', 'fleet.procurement.operations@northern-corridor-logistics.invalid');
  await page.fill('#contact-phone', '+1 (416) 555-0148 ext. 204');
  await page.selectOption('#contact-region', { index: 1 });
  await page.fill('#contact-project-notes', 'Multi-depot rollout across GTA and Ottawa facilities requiring staged delivery.');

  const contactReachability: Record<string, { top: number; bottom: number; occluded: boolean }> = {};
  for (const fieldId of contactFieldIds) {
    await page.locator(`#${fieldId}`).scrollIntoViewIfNeeded();
    const res = await page.evaluate((id: string) => {
      const panel = document.querySelector<HTMLElement>('[data-testid="quote-drawer"] > div');
      const body = panel?.querySelector<HTMLElement>('.overflow-y-auto');
      const footer = panel?.lastElementChild as HTMLElement | null;
      const bodyRect = body?.getBoundingClientRect();
      const footerRect = footer?.getBoundingClientRect();
      const el = document.getElementById(id);
      const r = el?.getBoundingClientRect();
      const occludedTop = Boolean(r && bodyRect && r.top < bodyRect.top - 1);
      const occludedBottom = Boolean(r && footerRect && r.bottom > footerRect.top + 1);
      return {
        top: r ? Math.round(r.top) : -1,
        bottom: r ? Math.round(r.bottom) : -1,
        occluded: !r || occludedTop || occludedBottom,
      };
    }, fieldId);
    contactReachability[fieldId] = res;
    if (res.occluded) {
      defects.push(`Drawer Step 2 field #${fieldId} occluded by sticky header/footer (${JSON.stringify(res)})`);
    }
  }

  const drawerStep2Check = await page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const issues: string[] = [];
    const drawer = document.querySelector<HTMLElement>('[data-testid="quote-drawer"]');
    const panel = drawer?.firstElementChild as HTMLElement | null;
    const body = panel?.querySelector<HTMLElement>('.overflow-y-auto');
    const footer = panel?.lastElementChild as HTMLElement | null;
    const footerRect = footer?.getBoundingClientRect();

    if (body && body.scrollWidth > body.clientWidth + 2) {
      issues.push(`Drawer Step 2 horizontal overflow (${body.scrollWidth} > ${body.clientWidth})`);
    }
    if (body) body.scrollTop = body.scrollHeight;
    const notesEl = document.getElementById('contact-project-notes');
    const notesRect = notesEl?.getBoundingClientRect();
    if (notesRect && footerRect && notesRect.bottom > footerRect.top + 1) {
      issues.push(
        `Drawer Step 2 notes field covered by sticky footer (${Math.round(notesRect.bottom)} > ${Math.round(footerRect.top)})`
      );
    }

    const step2Controls = Array.from(
      panel?.querySelectorAll<HTMLElement>('button, input, select, textarea') ?? []
    );
    for (const el of step2Controls) {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || el.closest('.hidden')) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.height < 34 || r.width < 34) {
        issues.push(`Drawer Step 2 small control: ${el.id || el.textContent?.trim()} (${Math.round(r.width)}x${Math.round(r.height)})`);
      }
    }

    const backBtn = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="quote-drawer"] button')).find((b) =>
      b.textContent?.includes('Back to Deployment')
    );
    const nextBtn = document.querySelector<HTMLElement>('[data-testid="step2-continue-btn"]');
    const bRect = backBtn?.getBoundingClientRect();
    const nRect = nextBtn?.getBoundingClientRect();
    if (!bRect || bRect.bottom > vh + 1 || bRect.right > vw + 1 || bRect.left < 0) {
      issues.push(`Drawer Step 2 button "Back to Deployment" outside viewport`);
    }
    if (!nRect || nRect.bottom > vh + 1 || nRect.right > vw + 1 || nRect.left < 0) {
      issues.push(`Drawer Step 2 button "Review RFQ" outside viewport`);
    }
    return {
      issues,
      scrollW: body?.scrollWidth ?? 0,
      clientW: body?.clientWidth ?? 0,
      scrollH: body?.scrollHeight ?? 0,
      clientH: body?.clientHeight ?? 0,
      backBtnBottom: bRect ? Math.round(bRect.bottom) : null,
      nextBtnBottom: nRect ? Math.round(nRect.bottom) : null,
    };
  });
  defects.push(...drawerStep2Check.issues);

  await page.locator('[data-testid="step2-continue-btn"]').click();
  await page.waitForSelector('[data-testid="drawer-step-3"]');

  // Audit Drawer Step 3 with long email & company & scroll check
  const drawerStep3Check = await page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const issues: string[] = [];
    const drawer = document.querySelector<HTMLElement>('[data-testid="quote-drawer"]');
    const panel = drawer?.firstElementChild as HTMLElement | null;
    const body = panel?.querySelector<HTMLElement>('.overflow-y-auto');
    const footer = panel?.lastElementChild as HTMLElement | null;
    const footerRect = footer?.getBoundingClientRect();

    if (body && body.scrollWidth > body.clientWidth + 2) {
      issues.push(`Drawer Step 3 horizontal overflow (scrollW=${body.scrollWidth} > clientW=${body.clientWidth})`);
    }
    const beforeScroll = body ? body.scrollTop : 0;
    if (body) body.scrollTop = body.scrollHeight;
    const afterScroll = body ? body.scrollTop : 0;
    if (body && body.scrollHeight > body.clientHeight && afterScroll <= beforeScroll) {
      issues.push('Drawer Step 3 body did not scroll');
    }

    const step3Cards = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="drawer-step-3"] > div'));
    for (let idx = 0; idx < step3Cards.length; idx++) {
      const c = step3Cards[idx];
      if (c.scrollWidth > c.clientWidth + 2) {
        issues.push(`Drawer Step 3 card ${idx} horizontal overflow (${c.scrollWidth} > ${c.clientWidth})`);
      }
    }
    const lastCard = step3Cards[step3Cards.length - 1];
    const lastRect = lastCard?.getBoundingClientRect();
    if (lastRect && footerRect && lastRect.bottom > footerRect.top + 1) {
      issues.push(`Drawer Step 3 last card covered by footer (${Math.round(lastRect.bottom)} > ${Math.round(footerRect.top)})`);
    }
    if (body) body.scrollTop = 0;

    const editBtn = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="quote-drawer"] button')).find((b) =>
      b.textContent?.includes('Edit Contact')
    );
    const submitBtn = document.querySelector<HTMLElement>('[data-testid="submit-rfq-btn"]');
    const eRect = editBtn?.getBoundingClientRect();
    const sRect = submitBtn?.getBoundingClientRect();
    if (!eRect || eRect.bottom > vh + 1 || eRect.right > vw + 1 || eRect.left < 0) {
      issues.push(`Drawer Step 3 button "Edit Contact" outside viewport`);
    }
    if (!sRect || sRect.bottom > vh + 1 || sRect.right > vw + 1 || sRect.left < 0) {
      issues.push(`Drawer Step 3 button "Submit Quotation Request" outside viewport`);
    }
    return {
      issues,
      scrollW: body?.scrollWidth ?? 0,
      clientW: body?.clientWidth ?? 0,
      scrollH: body?.scrollHeight ?? 0,
      clientH: body?.clientHeight ?? 0,
      editRect: eRect ? { top: Math.round(eRect.top), bottom: Math.round(eRect.bottom), right: Math.round(eRect.right) } : null,
      submitRect: sRect ? { top: Math.round(sRect.top), bottom: Math.round(sRect.bottom), right: Math.round(sRect.right) } : null,
    };
  });
  defects.push(...drawerStep3Check.issues);

  // Test Edit Contact back-navigation & Submit Confirmation layout
  await page.locator('[data-testid="quote-drawer"] button', { hasText: 'Edit Contact' }).click();
  await page.waitForSelector('[data-testid="drawer-step-2"]');
  await page.locator('[data-testid="step2-continue-btn"]').click();
  await page.waitForSelector('[data-testid="drawer-step-3"]');
  await page.locator('[data-testid="submit-rfq-btn"]').click();
  await page.waitForSelector('[data-testid="rfq-confirmation"]');

  const confirmCheck = await page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const body = document.querySelector<HTMLElement>('[data-testid="quote-drawer"] .overflow-y-auto');
    const confirmView = document.querySelector<HTMLElement>('[data-testid="rfq-confirmation"]');
    const beforeScroll = body ? body.scrollTop : 0;
    if (body) body.scrollTop = body.scrollHeight;
    const afterScroll = body ? body.scrollTop : 0;

    const newQuoteBtn = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="rfq-confirmation"] button')).find((b) =>
      b.textContent?.includes('Start a new quote')
    );
    const returnBtn = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="rfq-confirmation"] button')).find((b) =>
      b.textContent?.includes('Return to showroom')
    );
    const nRect = newQuoteBtn?.getBoundingClientRect();
    const rRect = returnBtn?.getBoundingClientRect();
    const issues: string[] = [];
    if (body && body.scrollWidth > body.clientWidth + 2) {
      issues.push(`Drawer confirmation overflow (${body.scrollWidth} > ${body.clientWidth})`);
    }
    if (confirmView && confirmView.scrollWidth > confirmView.clientWidth + 2) {
      issues.push(`Confirmation card overflow (${confirmView.scrollWidth} > ${confirmView.clientWidth})`);
    }
    if (body && body.scrollHeight > body.clientHeight && afterScroll <= beforeScroll) {
      issues.push('Confirmation view did not scroll');
    }
    if (!nRect || nRect.right > vw + 1 || nRect.left < 0 || nRect.bottom > vh + 1 || nRect.top < 0) {
      issues.push(`Confirmation "Start a new quote" outside viewport after scroll: ${JSON.stringify(nRect)}`);
    }
    if (!rRect || rRect.right > vw + 1 || rRect.left < 0 || rRect.bottom > vh + 1 || rRect.top < 0) {
      issues.push(`Confirmation "Return to showroom" outside viewport after scroll: ${JSON.stringify(rRect)}`);
    }
    return {
      issues,
      scrollW: body?.scrollWidth ?? 0,
      clientW: body?.clientWidth ?? 0,
      scrollDelta: Math.round(afterScroll - beforeScroll),
    };
  });
  defects.push(...confirmCheck.issues);

  evidence.drawer = {
    qtyAfterPlus,
    qtyAfterMinus,
    invalidQtyAlertVisible,
    contactReachability,
    step1: drawerStep1Check,
    step2: drawerStep2Check,
    step3: drawerStep3Check,
    confirmation: confirmCheck,
  };

  // Close drawer cleanly via Return to showroom before checking mobile nav drawer & page controls
  await page.locator('[data-testid="rfq-confirmation"] button', { hasText: 'Return to showroom' }).click();
  await page.waitForSelector('[data-testid="quote-drawer"]', { state: 'hidden' });

  // 4b. Check mobile nav drawer open/scroll/close at <= 768
  if (width <= 768) {
    const mobileToggle = page.locator('button[aria-controls="mobile-nav-drawer"]');
    if ((await mobileToggle.count()) > 0 && (await mobileToggle.isVisible())) {
      await mobileToggle.click();
      await page.waitForSelector('#mobile-nav-drawer');
      const mobileNavCheck = await page.evaluate(() => {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const navDrawer = document.getElementById('mobile-nav-drawer');
        const r = navDrawer?.getBoundingClientRect();
        const links = Array.from(navDrawer?.querySelectorAll<HTMLElement>('a, button') ?? []);
        const smallTargets = links
          .filter((el) => el.getBoundingClientRect().height < 36)
          .map((el) => `${el.textContent?.trim()}:${Math.round(el.getBoundingClientRect().height)}px`);
        return {
          right: r ? Math.round(r.right) : 0,
          bottom: r ? Math.round(r.bottom) : 0,
          vw,
          vh,
          scrollW: navDrawer?.scrollWidth ?? 0,
          clientW: navDrawer?.clientWidth ?? 0,
          smallTargets,
        };
      });
      if (
        mobileNavCheck.scrollW > mobileNavCheck.clientW + 2 ||
        mobileNavCheck.right > width + 2 ||
        mobileNavCheck.smallTargets.length > 0
      ) {
        defects.push(`Mobile nav drawer defect: ${JSON.stringify(mobileNavCheck)}`);
      }
      await page.keyboard.press('Escape');
      await page.waitForSelector('#mobile-nav-drawer', { state: 'hidden' });
    }
  }

  // 4c. Check tap target heights & unreadable font sizes on key interactive controls and text
  const uiSizingCheck = await page.evaluate(() => {
    const smallInteractive: string[] = [];
    const controls = Array.from(
      document.querySelectorAll<HTMLElement>('nav a, nav button, header a, header button, #fitment button, #fitment select, #hardware button, #spec-assist button, #spec-assist input, #policies button, footer a, footer button')
    );
    for (const el of controls) {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.height < 34 || r.width < 34) {
        smallInteractive.push(`${el.tagName.toLowerCase()}(${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24)}:${Math.round(r.width)}x${Math.round(r.height)})`);
      }
    }

    const tinyFonts: string[] = [];
    const textEls = Array.from(document.querySelectorAll<HTMLElement>('main p, main dd, main dt, main li, main button, footer a, footer div'));
    for (const el of textEls) {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const px = parseFloat(style.fontSize || '16');
      if (px < 10) {
        tinyFonts.push(`${el.tagName.toLowerCase()}(${px}px:${(el.textContent || '').trim().slice(0, 20)})`);
      }
    }
    return {
      smallInteractiveCount: smallInteractive.length,
      smallInteractiveSample: smallInteractive.slice(0, 8),
      tinyFontCount: tinyFonts.length,
      tinyFontSample: tinyFonts.slice(0, 5),
    };
  });
  if (uiSizingCheck.smallInteractiveCount > 0) {
    defects.push(`Small interactive targets (<34px): ${JSON.stringify(uiSizingCheck.smallInteractiveSample)}`);
  }
  if (uiSizingCheck.tinyFontCount > 0) {
    defects.push(`Unreadable tiny fonts (<10px): ${JSON.stringify(uiSizingCheck.tinyFontSample)}`);
  }

  // 4d. Check Controlled Test Mode (?mode=controlled-test) at this exact width:
  // switcher label, controlled test banner, policies, protected replay-check panel (if present), and confirmation
  await page.route('**/api/rfq', async (route: any) => {
    const reqBody = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        quoteId: 'RFQ-TEST-CT-8842',
        persistedAt: '2026-12-10T10:30:00.000Z',
        routingMode: 'controlled-test',
        rfqMode: 'controlled-test',
        supplierPilotReady: false,
        emailDelivery: { configured: true, attempted: true, delivered: true },
        deliveryProof: {
          frontendConfirmation: { allowedAfterServerConfirmation: true },
          durableRecording: { confirmed: true },
          providerAcceptance: { attempted: true, confirmed: true },
          mailboxReceipt: { status: 'pending-screenshot-verification' },
        },
        record: { payload: reqBody },
      }),
    });
  });

  await page.goto(`${URL}?mode=controlled-test`, { waitUntil: 'networkidle' });
  const controlledTestPageCheck = await page.evaluate(() => {
    const vw = window.innerWidth;
    const docScrollW = document.documentElement.scrollWidth;
    const bodyScrollW = document.body.scrollWidth;
    const issues: string[] = [];
    const nav = document.querySelector<HTMLElement>('nav[aria-label="Independent B2B storefront demonstrations"]');
    if (nav && nav.scrollWidth > nav.clientWidth + 2) {
      issues.push(`Controlled Test switcher nav overflow (${nav.scrollWidth} > ${nav.clientWidth})`);
    }
    const astSwitch = document.querySelector<HTMLElement>('[data-testid="switch-store-astrateq"]');
    if (astSwitch) {
      const r = astSwitch.getBoundingClientRect();
      if (astSwitch.scrollWidth > astSwitch.clientWidth + 2 || r.right > vw + 1) {
        issues.push(`Controlled Test switch pill overflow (scrollW=${astSwitch.scrollWidth}, clientW=${astSwitch.clientWidth}, right=${Math.round(r.right)}, vw=${vw})`);
      }
    }
    const banner = document.querySelector<HTMLElement>('[data-testid="controlled-test-banner"]');
    if (!banner) {
      issues.push('Missing controlled-test-banner');
    } else if (banner.scrollWidth > banner.clientWidth + 2 || banner.getBoundingClientRect().right > vw + 1) {
      issues.push(`Controlled Test banner overflow (${banner.scrollWidth} > ${banner.clientWidth})`);
    }
    for (const sel of ['header', '#top', '#categories', '#hardware', '#process', '#spec-assist', '#policies', 'footer']) {
      const el = document.querySelector<HTMLElement>(sel);
      if (el && (el.scrollWidth > el.clientWidth + 2 || el.getBoundingClientRect().right > vw + 2)) {
        issues.push(`Controlled Test ${sel} overflow (${el.scrollWidth} > ${el.clientWidth})`);
      }
    }
    return { docScrollW, bodyScrollW, issues };
  });
  if (controlledTestPageCheck.docScrollW > width || controlledTestPageCheck.bodyScrollW > width || controlledTestPageCheck.issues.length > 0) {
    defects.push(`Controlled Test responsive defects: ${JSON.stringify(controlledTestPageCheck)}`);
  }

  // Test Controlled Test RFQ confirmation evidence rows inside drawer
  await page.locator('[data-testid="add-to-quote-AST-104"]').click();
  await page.waitForSelector('[data-testid="quote-drawer"]');
  await page.locator('[data-testid="step1-continue-btn"]').click();
  await page.waitForSelector('[data-testid="drawer-step-2"]');
  await page.fill('#contact-full-name', 'Dwayne Prototype Tester');
  await page.fill('#contact-company', 'Astrateq Test Supplier');
  await page.fill('#contact-email', 'prototype-owner@example.invalid');
  await page.fill('#contact-phone', '+1 (416) 555-0199');
  await page.locator('[data-testid="step2-continue-btn"]').click();
  await page.waitForSelector('[data-testid="drawer-step-3"]');
  await page.locator('[data-testid="submit-rfq-btn"]').click();
  await page.waitForSelector('[data-testid="rfq-confirmation"]');

  const controlledConfirmCheck = await page.evaluate(() => {
    const body = document.querySelector<HTMLElement>('[data-testid="quote-drawer"] .overflow-y-auto');
    const ev = document.querySelector<HTMLElement>('[data-testid="rfq-delivery-evidence"]');
    const beforeScroll = body ? body.scrollTop : 0;
    if (body) body.scrollTop = body.scrollHeight;
    const afterScroll = body ? body.scrollTop : 0;
    const issues: string[] = [];
    if (body && body.scrollWidth > body.clientWidth + 2) {
      issues.push(`Controlled Test confirmation overflow (${body.scrollWidth} > ${body.clientWidth})`);
    }
    if (ev && ev.scrollWidth > ev.clientWidth + 2) {
      issues.push(`Controlled Test evidence box overflow (${ev.scrollWidth} > ${ev.clientWidth})`);
    }
    return { issues, scrollDelta: Math.round(afterScroll - beforeScroll) };
  });
  if (controlledConfirmCheck.issues.length > 0) {
    defects.push(`Controlled Test confirmation defects: ${JSON.stringify(controlledConfirmCheck)}`);
  }

  // 5. Check all 8 sections + interactive controls + Policies + Footer on the other 3 storefronts at this exact width
  for (const store of ['northlink', 'voltdepot', 'truenorth'] as const) {
    await page.goto(`${URL}?store=${store}`, { waitUntil: 'networkidle' });
    if (store === 'voltdepot') {
      const findBtn = page.locator('#charging-finder button[type="submit"]');
      if (await findBtn.count()) {
        await findBtn.click();
      }
    }
    const storeCheck = await page.evaluate(() => {
      const vw = window.innerWidth;
      const docScrollW = document.documentElement.scrollWidth;
      const bodyScrollW = document.body.scrollWidth;
      const issues: string[] = [];
      for (const sel of ['header', '#top', '#categories', '#hardware', '#process', '#spec-assist', '#policies', 'footer']) {
        const el = document.querySelector<HTMLElement>(sel);
        if (!el) {
          issues.push(`Missing ${sel}`);
          continue;
        }
        const r = el.getBoundingClientRect();
        if (el.scrollWidth > el.clientWidth + 2 || r.right > vw + 2) {
          issues.push(`${sel} overflow (${el.scrollWidth}>${el.clientWidth}, right=${Math.round(r.right)}>${vw})`);
        }
      }
      const controls = Array.from(
        document.querySelectorAll<HTMLElement>('nav a, nav button, header a, header button, #top button, #top a, #top select, #fitment button, #fitment select, #hardware button, #spec-assist button, #policies button, footer a, footer button')
      );
      for (const el of controls) {
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.height < 34 || r.width < 34) {
          issues.push(`small(${(el.getAttribute('aria-label') || el.textContent || el.id || '').trim().slice(0, 20)}:${Math.round(r.width)}x${Math.round(r.height)})`);
        }
      }
      return { vw, docScrollW, bodyScrollW, issues: issues.slice(0, 12) };
    });
    if (storeCheck.docScrollW > width || storeCheck.bodyScrollW > width || storeCheck.issues.length > 0) {
      defects.push(`Storefront "${store}" responsive defects: ${JSON.stringify(storeCheck)}`);
    }
  }

  await context.close();
  return { width, height, defects, evidence: { ...evidence, controlledTestPageCheck, controlledConfirmCheck, uiSizingCheck } };
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  let totalDefects = 0;
  try {
    for (const vp of WIDTHS) {
      const res = await auditViewport(browser, vp.width, vp.height);
      totalDefects += res.defects.length;
      console.log(`=== WIDTH ${vp.width}x${vp.height} | defects=${res.defects.length} ===`);
      console.log(JSON.stringify(res));
    }
    if (totalDefects > 0) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
