import {
  formatCad,
  getNormalizedProductMetadata,
  getTier1Price,
  type CatalogProduct,
  type CompatibilityMatrixEntry,
} from '../data/clientConfig';
import {
  evaluateStorefrontVehicleFitment,
  STOREFRONTS,
  type StorefrontConfig,
  type StorefrontId,
} from '../data/storefronts';

export interface SpecAssistSectionBlock {
  title: string;
  items: string[];
  tone?: 'default' | 'verified' | 'warning' | 'muted';
}

export interface SpecAssistAnswer {
  answer: string;
  sections: SpecAssistSectionBlock[];
  sourceNote: string;
  matchedSkus: string[];
  isFitmentResponse: boolean;
  isVerifiedFitment?: boolean;
}

const FITMENT_INTENT_PATTERN =
  /\b(fit|fits|fitment|compatible|compatibility|verified|verify|work with|work on|install on|support on|suitable for|toyota|hiace|ford|transit|rivian|edv|freightliner|cascadia|sprinter|mercedes|promaster|ram|isuzu|kenworth|peterbilt|volvo|chevy|chevrolet|gmc|nissan|hino|unlisted|202\d\s+vehicle)\b/i;

const VEHICLE_MENTION_PATTERN =
  /\b(toyota|hiace|ford|transit|e-transit|f-550|rivian|edv|freightliner|cascadia|sprinter|mercedes|promaster|ram|isuzu|npr|kenworth|peterbilt|volvo|chevy|chevrolet|gmc|nissan|hino|van|truck|chassis|tractor|vehicle)\b/i;

const UNIVERSAL_FITMENT_PATTERN =
  /\b(every|all|any|entire|universal|guarantee|guaranteed|always works|unlisted|not listed)\b/i;

const MAX_VOLTAGE_QUERY_PATTERN =
  /\b(max(?:imum)?\s+(?:supported\s+)?voltage|peak\s+voltage|surge\s+voltage|voltage\s+limit|overvoltage|min(?:imum)?\s+voltage|exact\s+voltage\s+range)\b/i;

const CERTIFICATION_QUERY_PATTERN =
  /\b(certif(?:y|ied|ication|ications)?|ul\s*listed|ul|fcc|ce|csa|iso|rohs|sae|mil-std|fmcsa|ptcrb|ece|ip69k|safety\s+standard|regulatory|compliance\s+approval|approved\s+by)\b/i;

const HARNESS_QUERY_PATTERN =
  /\b(harness|wiring\s+kit|y-splitter|adapter\s+cable|which\s+(?:installation\s+)?harness|required\s+harness|contains\s+no\s+harness|no\s+harness\s+information)\b/i;

const OTHER_UNAVAILABLE_META_PATTERN =
  /\b(stock|inventory|in\s+stock|lead\s+time|delivery\s+date|manufacturer|oem|install\s+step|wiring\s+diagram|pinout|operating\s+temp(?:erature)?|weight|dimensions|resolution|storage\s+capacity|cellular\s+band|warranty\s+period)\b/i;

const COMPARISON_PATTERN = /\b(compare|comparison|vs\.?|versus|difference\s+between)\b/i;

const INSTALLATION_QUERY_PATTERN = /\b(install|installation|mounting|commission|setup)\b/i;

const CLASS_8_QUERY_PATTERN = /\bclass\s*8\b/i;

const LOOKUP_DISCLAIMER_NOTE = 'Spec Assist is a catalogue lookup, not a live AI backend.';

interface ProductTypeRule {
  id: string;
  label: string;
  queryPattern: RegExp;
  matchesProduct: (product: CatalogProduct) => boolean;
}

const PRODUCT_TYPE_RULES: ProductTypeRule[] = [
  {
    id: 'dashcam',
    label: 'dashcam/camera',
    queryPattern: /\b(dashcams?|dash\s+cams?|event\s+cameras?|video\s+cameras?)\b/i,
    matchesProduct: (p) =>
      /\b(dashcam|camera)\b/i.test(`${p.name} ${p.model ?? ''} ${p.description}`) ||
      p.keywords.some((kw) => kw === 'dashcam' || kw === 'camera'),
  },
  {
    id: 'gateway',
    label: 'telematics gateway',
    queryPattern: /\b(gateways?|telematics\s+gateways?|eld\s+gateways?)\b/i,
    matchesProduct: (p) =>
      /\bgateway\b/i.test(`${p.name} ${p.model ?? ''} ${p.description}`) ||
      p.keywords.includes('gateway'),
  },
  {
    id: 'radar',
    label: 'blind-spot radar',
    queryPattern: /\b(radars?|blind[-\s]?spot)\b/i,
    matchesProduct: (p) =>
      /\b(radar|blind[-\s]?spot)\b/i.test(`${p.name} ${p.model ?? ''} ${p.description}`) ||
      p.keywords.some((kw) => kw.includes('radar') || kw.includes('blind')),
  },
  {
    id: 'charger',
    label: 'charger / EVSE controller',
    queryPattern:
      /\b(chargers?|evse|charger\s+controllers?|pedestals?|wallbox(?:es)?|dispensers?)\b/i,
    matchesProduct: (p) =>
      /\b(charger|pedestal|wallbox|dispenser)\b/i.test(
        `${p.name} ${p.model ?? ''} ${p.description}`
      ) ||
      p.keywords.some((kw) =>
        ['charger', 'pedestal', 'wallbox', 'dispenser'].includes(kw)
      ),
  },
  {
    id: 'load_controller',
    label: 'load management controller',
    queryPattern: /\b(load\s+(?:management|controllers?)|load\s+balancing)\b/i,
    matchesProduct: (p) =>
      /\b(load\s+controller|energy\s+controller)\b/i.test(`${p.name} ${p.description}`) ||
      (p.keywords.includes('load') && p.keywords.includes('controller')),
  },
  {
    id: 'metering',
    label: 'CT sub-metering kit',
    queryPattern: /\b(metering|sub[-\s]?metering|ct\s+metering)\b/i,
    matchesProduct: (p) =>
      /\b(metering|sub[-\s]?metering)\b/i.test(`${p.name} ${p.description}`) ||
      p.keywords.some((kw) => kw === 'metering' || kw === 'ct'),
  },
  {
    id: 'harness',
    label: 'wiring harness / Y-splitter',
    queryPattern: /\b(harness(?:es)?|y[-\s]?splitters?|wiring\s+bundles?)\b/i,
    matchesProduct: (p) =>
      /\b(harness|y[-\s]?splitter)\b/i.test(`${p.name} ${p.model ?? ''} ${p.description}`) ||
      p.keywords.some((kw) => kw === 'harness' || kw === 'y-splitter' || kw === 'wiring'),
  },
  {
    id: 'tracker',
    label: 'GPS tracker',
    queryPattern: /\b(trackers?|gps\s+trackers?)\b/i,
    matchesProduct: (p) =>
      /\btracker\b/i.test(`${p.name} ${p.description}`) || p.keywords.includes('tracker'),
  },
  {
    id: 'eld_tablet',
    label: 'ELD compliance tablet',
    queryPattern: /\b(eld\s+tablets?|tablets?|cab\s+displays?|terminals?)\b/i,
    matchesProduct: (p) =>
      /\b(tablet|terminal|display)\b/i.test(`${p.name} ${p.description}`) ||
      p.keywords.includes('tablet'),
  },
  {
    id: 'beacon',
    label: 'trailer / asset beacon',
    queryPattern: /\b(beacons?|trailer\s+beacons?|asset\s+beacons?)\b/i,
    matchesProduct: (p) =>
      /\bbeacon\b/i.test(`${p.name} ${p.description}`) || p.keywords.includes('beacon'),
  },
  {
    id: 'probe_sensor',
    label: 'sensor / probe',
    queryPattern: /\b(sensors?|probes?|fatigue\s+sensors?|cold[-\s]?chain\s+sensors?|park[-\s]?assist)\b/i,
    matchesProduct: (p) =>
      /\b(sensor|probe|alarm)\b/i.test(`${p.name} ${p.model ?? ''} ${p.description}`) ||
      p.keywords.some((kw) => ['sensor', 'probe', 'fatigue'].includes(kw)),
  },
  {
    id: 'antenna',
    label: 'antenna',
    queryPattern: /\b(antennas?|mimo)\b/i,
    matchesProduct: (p) =>
      /\b(antenna|mimo)\b/i.test(`${p.name} ${p.description}`) ||
      p.keywords.some((kw) => kw === 'antenna' || kw === 'mimo'),
  },
  {
    id: 'shelving',
    label: 'van shelving',
    queryPattern: /\b(shelving|shelves|storage\s+shelving)\b/i,
    matchesProduct: (p) =>
      /\bshelving\b/i.test(`${p.name} ${p.description}`) || p.keywords.includes('shelving'),
  },
  {
    id: 'partition',
    label: 'safety partition / bulkhead',
    queryPattern: /\b(partitions?|bulkheads?|safety\s+kits?)\b/i,
    matchesProduct: (p) =>
      /\b(partition|bulkhead|park-assist|alarm)\b/i.test(`${p.name} ${p.description}`) ||
      p.keywords.some((kw) => ['partition', 'bulkhead', 'safety'].includes(kw)),
  },
  {
    id: 'lightbar',
    label: 'LED lightbar / lighting',
    queryPattern: /\b(lightbars?|light\s+bars?|lighting|strobes?)\b/i,
    matchesProduct: (p) =>
      /\b(lightbar|strobe|light)\b/i.test(`${p.name} ${p.description}`) ||
      p.keywords.some((kw) => ['lightbar', 'lighting', 'strobe'].includes(kw)),
  },
  {
    id: 'rack',
    label: 'ladder rack',
    queryPattern: /\b(ladder\s+racks?|racks?)\b/i,
    matchesProduct: (p) =>
      /\brack\b/i.test(`${p.name} ${p.description}`) || p.keywords.includes('rack'),
  },
  {
    id: 'inverter',
    label: 'power inverter',
    queryPattern: /\b(inverters?|power\s+inverters?)\b/i,
    matchesProduct: (p) =>
      /\binverter\b/i.test(`${p.name} ${p.description}`) || p.keywords.includes('inverter'),
  },
  {
    id: 'bollard',
    label: 'protection bollard',
    queryPattern: /\b(bollards?)\b/i,
    matchesProduct: (p) =>
      /\bbollard\b/i.test(`${p.name} ${p.description}`) || p.keywords.includes('bollard'),
  },
];

function getRequestedProductTypes(query: string): ProductTypeRule[] {
  return PRODUCT_TYPE_RULES.filter((rule) => rule.queryPattern.test(query));
}

function normalizeText(input: string): string {
  return input.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').replace(/\s+/g, ' ').trim();
}

function extractMentionedSkus(query: string, catalog: CatalogProduct[]): CatalogProduct[] {
  const qLower = query.toLowerCase();
  const matched: CatalogProduct[] = [];
  for (const product of catalog) {
    const skuRe = new RegExp(`\\b${product.sku.toLowerCase().replace('-', '[-\\s]?')}\\b`, 'i');
    if (skuRe.test(qLower) || qLower.includes(product.name.toLowerCase())) {
      matched.push(product);
    }
  }
  return matched;
}

function isSpecOnlyTruckQuery(query: string): boolean {
  const q = normalizeText(query);
  if (UNIVERSAL_FITMENT_PATTERN.test(q)) {
    return false;
  }
  const hasSpecificVehicleMakeOrModel =
    /\b(toyota|hiace|ford|transit|rivian|edv|freightliner|cascadia|sprinter|mercedes|promaster|ram|isuzu|npr|kenworth|peterbilt|volvo|hino|unlisted)\b/i.test(
      q
    );
  const hasCategoryOrSpecIntent =
    /\b(which|what|compare|vs|versus|show|dashcam|dashcams|gateway|gateways|radar|charger|chargers|pedestal|pedestals|wallbox|dispenser|bollard|metering|controller|sensor|harness|tracker|trackers|eld|tablet|beacon|antenna|reefer|cold-chain|shelving|partition|bulkhead|lightbar|rack|inverter|alarm|24v|12v|9-32v|9-36v|208|240v|480v|600v|3-phase|19\.2kw|120kw|3000w|ip68|ip67|ip66|ip65|ip54|nema|j1939|obd|ocpp|modbus|can|usb-c|lte|ble|price|tier|tiers|cad|cost)\b/i.test(
      q
    );

  return !hasSpecificVehicleMakeOrModel && hasCategoryOrSpecIntent;
}

function matchesMatrixEntry(
  query: string,
  storefront: StorefrontConfig
): {
  entry?: CompatibilityMatrixEntry;
  mentionedProducts: CatalogProduct[];
} {
  const q = normalizeText(query);
  const mentionedProducts = extractMentionedSkus(query, storefront.products);

  for (const entry of storefront.compatibilityMatrix) {
    const hasYear = q.includes(normalizeText(entry.year));
    const hasMake = q.includes(normalizeText(entry.make));
    const hasModel = q.includes(normalizeText(entry.model));
    const normalizedClass = normalizeText(entry.vehicleClass);
    const mentionedOtherClass = storefront.fitmentOptions.vehicleClasses.some((vc) => {
      const n = normalizeText(vc);
      return n !== normalizedClass && q.includes(n);
    });

    if (hasYear && hasMake && hasModel && !mentionedOtherClass) {
      return { entry, mentionedProducts };
    }
  }

  return { mentionedProducts };
}

const QUERY_STOPWORDS = new Set([
  'the',
  'is',
  'are',
  'was',
  'were',
  'be',
  'if',
  'no',
  'not',
  'in',
  'on',
  'at',
  'to',
  'for',
  'of',
  'or',
  'and',
  'with',
  'by',
  'from',
  'this',
  'that',
  'these',
  'those',
  'what',
  'which',
  'who',
  'how',
  'when',
  'where',
  'why',
  'can',
  'you',
  'your',
  'does',
  'do',
  'did',
  'has',
  'have',
  'had',
  'will',
  'would',
  'could',
  'should',
  'any',
  'all',
  'every',
  'there',
  'available',
  'published',
  'specification',
  'specifications',
  'specs',
  'spec',
  'product',
  'products',
  'catalogue',
  'catalog',
  'information',
  'contains',
  'required',
  'supported',
  'support',
  'supports',
  'maximum',
  'minimum',
  'show',
  'sample',
  'cad',
  'pricing',
  'tiers',
  'tier',
  'trucks',
  'truck',
]);

function matches24vSpec(product: CatalogProduct): boolean {
  const power = product.specs.power.toLowerCase();
  return /\b24v\b|9[–-]32v|9[–-]36v/i.test(power) && !power.includes('240v');
}

function findMatchingProducts(
  query: string,
  catalog: CatalogProduct[],
  options: { suppressGenericHarnessBoost?: boolean } = {}
): {
  directMatches: CatalogProduct[];
  related24vProducts: CatalogProduct[];
  requestedTypes: ProductTypeRule[];
} {
  const explicitlyMentioned = extractMentionedSkus(query, catalog);
  const requestedTypes = getRequestedProductTypes(query);

  if (explicitlyMentioned.length > 0) {
    return {
      directMatches: explicitlyMentioned,
      related24vProducts: [],
      requestedTypes,
    };
  }

  const q = normalizeText(query);
  const asks24v = /\b24v\b/i.test(q);
  const tokens = q.split(' ').filter((t) => {
    if (t.length < 2) return false;
    if (QUERY_STOPWORDS.has(t)) return false;
    if (
      options.suppressGenericHarnessBoost &&
      ['harness', 'wiring', 'cable', 'install', 'installation', 'accessory'].includes(t)
    ) {
      return false;
    }
    return true;
  });

  const scored = catalog.map((product) => {
    let score = 0;
    const skuLower = product.sku.toLowerCase();
    const nameLower = product.name.toLowerCase();
    const catLower = product.category.toLowerCase();
    const specBlob = `${product.specs.power} ${product.specs.interface} ${product.specs.ipRating} ${product.description}`.toLowerCase();

    if (q.includes(skuLower)) score += 24;
    if (requestedTypes.length > 0 && requestedTypes.some((rule) => rule.matchesProduct(product))) {
      score += 14;
    }
    if (
      CLASS_8_QUERY_PATTERN.test(q) &&
      (matches24vSpec(product) || product.specs.interface.includes('J1939'))
    ) {
      score += 4;
    }
    if (asks24v && matches24vSpec(product)) {
      score += 8;
    }
    if (/\b12v\b/i.test(q) && /\b12v\b|9[–-]32v|9[–-]36v/i.test(product.specs.power)) {
      score += 8;
    }
    if (q.includes('480v') && specBlob.includes('480v')) {
      score += 10;
    }
    if (q.includes('240v') && specBlob.includes('240v')) {
      score += 8;
    }
    if (q.includes('ocpp') && specBlob.includes('ocpp')) {
      score += 8;
    }

    for (const token of tokens) {
      if (skuLower.includes(token)) score += 6;
      if (nameLower.includes(token)) score += 4;
      if (catLower.includes(token)) score += 3;
      if (specBlob.includes(token)) score += 3;
      if (product.keywords.some((kw) => kw.includes(token) || token.includes(kw))) {
        score += 4;
      }
    }

    return { product, score };
  });

  const candidates = scored
    .filter((item) => item.score >= 6)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.product);

  // Strict product-type filtering: when a specific product type is asked (e.g. dashcams),
  // direct matches only include products matching the asked-for type(s).
  if (requestedTypes.length > 0) {
    const directMatches = candidates.filter((p) =>
      requestedTypes.some((rule) => rule.matchesProduct(p))
    );
    const directSkus = new Set(directMatches.map((p) => p.sku));
    const related24vProducts = asks24v
      ? catalog.filter((p) => !directSkus.has(p.sku) && matches24vSpec(p))
      : [];
    return { directMatches, related24vProducts, requestedTypes };
  }

  return {
    directMatches: candidates,
    related24vProducts: [],
    requestedTypes,
  };
}

function formatPricingBullet(product: CatalogProduct, currency = 'CAD'): string {
  const tier1 = getTier1Price(product);
  const tier2 = product.tiers[1];
  const tier3 = product.tiers[2];
  const parts = [`${product.sku}: 1–9 Units: ${formatCad(tier1, currency)} / ${product.unitLabel}`];
  if (tier2 && tier2.unitPrice !== null) {
    parts.push(`${tier2.label}: ${formatCad(tier2.unitPrice, currency)} / ${product.unitLabel}`);
  }
  if (tier3) {
    parts.push(
      tier3.unitPrice !== null
        ? `${tier3.label}: ${formatCad(tier3.unitPrice, currency)} / ${product.unitLabel}`
        : `${tier3.label}: ${tier3.formalQuoteText ?? 'Subject to formal fleet quote'}`
    );
  }
  return parts.join(' · ');
}

function formatPowerInterfaceBullet(product: CatalogProduct): string {
  return `${product.sku}: Power ${product.specs.power} · Interface ${product.specs.interface} · Rating ${product.specs.ipRating}`;
}

function formatProductTypeMismatchNote(
  product: CatalogProduct,
  requestedTypes: ProductTypeRule[] = []
): string {
  const targetDesc =
    requestedTypes.length > 0
      ? requestedTypes.map((r) => r.label).join(' or ')
      : 'requested product type';
  const lower = product.name.toLowerCase();
  if (lower.includes('gateway')) return `telematics gateway, not a ${targetDesc}`;
  if (lower.includes('radar')) return `blind-spot radar kit, not a ${targetDesc}`;
  if (lower.includes('fatigue') || lower.includes('sensor')) return `cabin sensor, not a ${targetDesc}`;
  if (lower.includes('harness') || lower.includes('splitter')) return `wiring harness, not a ${targetDesc}`;
  return `${product.category}, not a ${targetDesc}`;
}

function buildStructuredResponse(params: {
  sections: SpecAssistSectionBlock[];
  citedSkus: string[];
  isFitmentResponse: boolean;
  isVerifiedFitment?: boolean;
}): SpecAssistAnswer {
  const { sections, citedSkus, isFitmentResponse, isVerifiedFitment } = params;
  const sourcePrefix =
    citedSkus.length > 0 ? `Source SKUs: ${citedSkus.join(', ')}` : 'Source: Published sample catalogue';
  const sourceNote = `${sourcePrefix} · ${LOOKUP_DISCLAIMER_NOTE}`;

  const answerText = [
    ...sections.map(
      (sec) => `${sec.title}:\n${sec.items.map((item) => `• ${item}`).join('\n')}`
    ),
    sourceNote,
  ].join('\n\n');

  return {
    answer: answerText,
    sections,
    sourceNote,
    matchedSkus: citedSkus,
    isFitmentResponse,
    isVerifiedFitment,
  };
}

function buildFitmentNoteForProducts(
  query: string,
  products: CatalogProduct[]
): { items: string[]; isWarning: boolean } {
  const asksClass8 = CLASS_8_QUERY_PATTERN.test(query);
  const items: string[] = [];

  if (asksClass8) {
    items.push('Class 8 fitment requires supplier confirmation.');
  }

  for (const p of products) {
    const meta = getNormalizedProductMetadata(p);
    if (meta.compatibilityProfile.deploymentEnvironment === 'stationary-depot') {
      items.push(`${p.sku}: Not Compatible for on-vehicle chassis mounting (stationary depot equipment).`);
    } else {
      items.push(`${p.sku}: ${meta.compatibilityProfile.scopeNote}`);
    }
  }

  if (items.length === 0) {
    items.push(
      asksClass8
        ? 'Class 8 fitment requires supplier confirmation.'
        : 'Vehicle compatibility is not verified from electrical specs alone and requires supplier confirmation.'
    );
  }

  return { items, isWarning: true };
}

export function answerSpecAssistQuestion(
  rawQuery: string,
  storefrontId: StorefrontId = 'astrateq'
): SpecAssistAnswer {
  const query = rawQuery.trim();
  const storefront = STOREFRONTS[storefrontId] ?? STOREFRONTS.astrateq;
  const catalog = storefront.products;

  if (!query) {
    return buildStructuredResponse({
      sections: [
        {
          title: 'Direct catalogue matches',
          items: [
            'No query entered yet. Ask about SKU specifications, power input, interface, CAD pricing tiers, product comparisons, or exact vehicle fitment.',
          ],
        },
      ],
      citedSkus: [],
      isFitmentResponse: false,
    });
  }

  const explicitSkus = extractMentionedSkus(query, catalog);

  const boundedRangeSkus = catalog.filter((p) => /\d+\s*[–-]\s*\d+\s*v/i.test(p.specs.power));
  const nominalOnlySkus = catalog.filter((p) => !/\d+\s*[–-]\s*\d+\s*v/i.test(p.specs.power));
  const formatVoltageSummary = () => {
    const boundedText =
      boundedRangeSkus.length > 0
        ? `Bounded numeric DC ranges: ${boundedRangeSkus.map((p) => `${p.sku} (${p.specs.power})`).join(', ')}.`
        : `No SKU in the ${storefront.brandName} demonstration catalogue publishes a numeric min/max DC voltage window.`;
    const nominalText =
      nominalOnlySkus.length > 0
        ? `Nominal/service values only: ${nominalOnlySkus.map((p) => `${p.sku} (${p.specs.power})`).join(', ')}.`
        : '';
    return [boundedText, nominalText].filter(Boolean).join(' ');
  };

  // 1. Missing electrical limits (e.g. maximum supported voltage when unpublished)
  if (MAX_VOLTAGE_QUERY_PATTERN.test(query)) {
    const targets =
      explicitSkus.length > 0 ? explicitSkus : findMatchingProducts(query, catalog).directMatches;
    const targetList = targets.slice(0, 3);

    const evidenceItems =
      targetList.length > 0
        ? targetList.map((p) => {
            const hasBoundedRange = /\d+\s*[–-]\s*\d+\s*v/i.test(p.specs.power);
            return hasBoundedRange
              ? `${p.sku}: Published range is "${p.specs.power}" only (surge/peak transient limits unpublished).`
              : `${p.sku}: Published nominal value is "${p.specs.power}" only (no numeric min/max or peak surge limits published).`;
          })
        : [`In the ${storefront.brandName} demonstration catalogue: ${formatVoltageSummary()}`];

    return buildStructuredResponse({
      sections: [
        {
          title: 'Direct catalogue matches',
          items:
            targetList.length > 0
              ? targetList.map((p) => `${p.sku} — ${p.name} (${p.category})`)
              : ['No single SKU narrowed — see electrical catalogue summary below.'],
        },
        {
          title: 'Power/interface evidence',
          items: evidenceItems,
        },
        {
          title: 'Fitment status',
          items: ['Nominal or bounded voltage specs alone do not verify chassis compatibility.'],
          tone: 'warning',
        },
        {
          title: 'Pricing shown',
          items:
            targetList.length > 0
              ? targetList.map((p) => formatPricingBullet(p, storefront.currency))
              : [`Specify a product SKU to view ${storefront.currency} volume tiers.`],
        },
        {
          title: 'Supplier confirmation needed',
          items: [
            'Exact maximum continuous, cranking-dip, and load-dump surge voltage limits (unavailable in demonstration catalogue).',
          ],
          tone: 'warning',
        },
      ],
      citedSkus: targetList.map((p) => p.sku),
      isFitmentResponse: false,
    });
  }

  // 2. Undocumented regulatory/safety certifications
  if (CERTIFICATION_QUERY_PATTERN.test(query)) {
    const targets =
      explicitSkus.length > 0 ? explicitSkus : findMatchingProducts(query, catalog).directMatches;
    const targetList = targets.slice(0, 3);

    return buildStructuredResponse({
      sections: [
        {
          title: 'Direct catalogue matches',
          items:
            targetList.length > 0
              ? targetList.map((p) => `${p.sku} — ${p.name} (${p.category})`)
              : [`${storefront.brandName} demonstration catalogue checked (no compliance certificates published).`],
        },
        {
          title: 'Power/interface evidence',
          items:
            targetList.length > 0
              ? targetList.map(
                  (p) =>
                    `${p.sku}: Power ${p.specs.power} · Interface ${p.specs.interface} · Ingress rating ${p.specs.ipRating} (enclosure IP/NEMA rating is not a regulatory or safety certification).`
                )
              : ['Only IP / NEMA enclosure ratings are published in sample product records.'],
        },
        {
          title: 'Fitment status',
          items: ['Regulatory approval status cannot be inferred from enclosure ratings or voltage specs.'],
          tone: 'warning',
        },
        {
          title: 'Pricing shown',
          items:
            targetList.length > 0
              ? targetList.map((p) => formatPricingBullet(p, storefront.currency))
              : [`Specify a SKU to display sample ${storefront.currency} pricing tiers.`],
        },
        {
          title: 'Supplier confirmation needed',
          items: [
            'Formal regulatory, wireless, emissions, safety, or OEM certifications (FCC, UL, CSA, CE, SAE, FMCSA, ISO) are unavailable in this demonstration catalogue and must be requested via RFQ.',
          ],
          tone: 'warning',
        },
      ],
      citedSkus: targetList.map((p) => p.sku),
      isFitmentResponse: false,
    });
  }

  // 3. Harness questions
  if (HARNESS_QUERY_PATTERN.test(query) && !COMPARISON_PATTERN.test(query)) {
    const targets =
      explicitSkus.length > 0
        ? explicitSkus
        : findMatchingProducts(query, catalog, { suppressGenericHarnessBoost: true }).directMatches;
    const targetList = targets.slice(0, 3);

    return buildStructuredResponse({
      sections: [
        {
          title: 'Direct catalogue matches',
          items:
            targetList.length > 0
              ? targetList.map((p) => `${p.sku} — ${p.name} (${p.category})`)
              : ['No vehicle-specific harness requirement is listed without a target SKU and vehicle year/make/model/class.'],
        },
        {
          title: 'Power/interface evidence',
          items:
            targetList.length > 0
              ? targetList.map((p) => {
                  const meta = getNormalizedProductMetadata(p);
                  return `${p.sku}: ${p.specs.power} · ${p.specs.interface} — ${meta.accessoryRequirements.note}`;
                })
              : ['Harness connector pinouts depend on both hardware SKU and vehicle chassis interface.'],
        },
        {
          title: 'Fitment status',
          items: [
            'Required vs. optional vehicle-specific harness compatibility is not confirmed from SKU metadata alone.',
          ],
          tone: 'warning',
        },
        {
          title: 'Pricing shown',
          items:
            targetList.length > 0
              ? targetList.map((p) => formatPricingBullet(p, storefront.currency))
              : [
                  `Specify a product or accessory SKU (such as ${storefront.recommendedAddonSku}) to view sample ${storefront.currency} tiers.`,
                ],
        },
        {
          title: 'Supplier confirmation needed',
          items: [
            'Vehicle-specific connector pinouts, adapter cables, and whether an accessory harness is mandatory for your chassis.',
          ],
          tone: 'warning',
        },
      ],
      citedSkus: targetList.map((p) => p.sku),
      isFitmentResponse: false,
    });
  }

  // 4. Universal compatibility / guarantees / unlisted vehicles
  if (
    UNIVERSAL_FITMENT_PATTERN.test(query) &&
    (FITMENT_INTENT_PATTERN.test(query) || VEHICLE_MENTION_PATTERN.test(query))
  ) {
    const targetList = explicitSkus.slice(0, 3);
    const matrixSummaryNote =
      storefront.compatibilityMatrix.length > 0
        ? `Published sample matrix records exist only for exact combinations (${storefront.compatibilityMatrix
            .map(
              (m) =>
                `${m.year} ${m.make} ${m.model} ${m.vehicleClass} is ${
                  m.status === 'verified' && m.compatibleSkus?.length
                    ? `Verified for ${m.compatibleSkus.join(' and ')}`
                    : m.status === 'not-compatible'
                      ? 'Not Compatible'
                      : 'Requires Confirmation'
                }`
            )
            .join('; ')}).`
        : `No vehicle combination is pre-verified in the published ${storefront.brandName} sample matrix; supplier confirmation is required for every chassis.`;

    return buildStructuredResponse({
      sections: [
        {
          title: 'Direct catalogue matches',
          items:
            targetList.length > 0
              ? targetList.map((p) => `${p.sku} — ${p.name} (${p.category})`)
              : ['Compatibility cannot be guaranteed across any entire vehicle make, model family, or unlisted vehicle.'],
        },
        {
          title: 'Power/interface evidence',
          items:
            targetList.length > 0
              ? targetList.map(formatPowerInterfaceBullet)
              : ['Electrical compatibility (e.g., 12V/24V or 9–32V DC) does not establish chassis-wide fitment.'],
        },
        {
          title: 'Fitment status',
          items: [
            'Requires Confirmation — compatibility is never inferred across brands, years, or vehicle classes.',
            matrixSummaryNote,
          ],
          tone: 'warning',
        },
        {
          title: 'Pricing shown',
          items:
            targetList.length > 0
              ? targetList.map((p) => formatPricingBullet(p, storefront.currency))
              : [`Select an exact SKU in the hardware catalogue to review ${storefront.currency} pricing tiers.`],
        },
        {
          title: 'Supplier confirmation needed',
          items: [
            'Submit your exact vehicle year, make, model, vehicle class, and power source via RFQ for engineering sign-off.',
          ],
          tone: 'warning',
        },
      ],
      citedSkus: targetList.map((p) => p.sku),
      isFitmentResponse: true,
      isVerifiedFitment: false,
    });
  }

  // 5. Vehicle-specific fitment lookup
  const isFitmentQuery =
    !isSpecOnlyTruckQuery(query) &&
    (FITMENT_INTENT_PATTERN.test(query) || VEHICLE_MENTION_PATTERN.test(query));

  if (isFitmentQuery) {
    const matrixResult = matchesMatrixEntry(query, storefront);
    const mentionedDepot = explicitSkus.find(
      (p) =>
        getNormalizedProductMetadata(p).compatibilityProfile.deploymentEnvironment ===
          'stationary-depot' ||
        p.category === 'EV Power & Diagnostics' ||
        p.category === 'AC Depot Chargers' ||
        p.category === 'DC Fast Charging'
    );

    if (mentionedDepot) {
      const meta = getNormalizedProductMetadata(mentionedDepot);
      return buildStructuredResponse({
        sections: [
          {
            title: 'Direct catalogue matches',
            items: [`${mentionedDepot.sku} — ${mentionedDepot.name} (${mentionedDepot.category})`],
          },
          {
            title: 'Power/interface evidence',
            items: [
              formatPowerInterfaceBullet(mentionedDepot),
              'Stationary depot infrastructure hardware — not an in-vehicle mounted unit.',
            ],
          },
          {
            title: 'Fitment status',
            items: [
              `Not Compatible for in-vehicle chassis mounting: ${meta.compatibilityProfile.scopeNote}`,
            ],
            tone: 'warning',
          },
          {
            title: 'Pricing shown',
            items: [formatPricingBullet(mentionedDepot, storefront.currency)],
          },
          {
            title: 'Supplier confirmation needed',
            items: [
              'Confirm depot site electrical service, OCPP network setup, and charging bay layout via RFQ.',
            ],
            tone: 'warning',
          },
        ],
        citedSkus: [mentionedDepot.sku],
        isFitmentResponse: true,
        isVerifiedFitment: false,
      });
    }

    if (matrixResult.entry) {
      const entry = matrixResult.entry;
      const requestedProduct = explicitSkus[0];
      const requestedSku = requestedProduct?.sku;
      const evalResult = evaluateStorefrontVehicleFitment(
        storefront.id,
        {
          year: entry.year,
          make: entry.make,
          model: entry.model,
          vehicleClass: entry.vehicleClass,
        },
        undefined,
        requestedSku
      );

      if (evalResult.status === 'verified') {
        const verifiedScope = entry.compatibleSkus?.length
          ? entry.compatibleSkus
          : requestedSku
            ? [requestedSku]
            : [];
        const targetProducts = requestedProduct
          ? [requestedProduct]
          : catalog.filter((p) => verifiedScope.includes(p.sku));
        const harnessSku = entry.recommendedHarnessSku;
        const citedSkus = Array.from(
          new Set([
            ...targetProducts.map((p) => p.sku),
            ...(harnessSku ? [harnessSku] : []),
          ])
        );

        return buildStructuredResponse({
          sections: [
            {
              title: 'Direct catalogue matches',
              items:
                targetProducts.length > 0
                  ? targetProducts.map((p) => `${p.sku} — ${p.name} (${p.category})`)
                  : [`Sample matrix entry: ${entry.year} ${entry.make} ${entry.model} (${entry.vehicleClass})`],
            },
            {
              title: 'Power/interface evidence',
              items: targetProducts.map(formatPowerInterfaceBullet),
            },
            {
              title: 'Fitment status',
              items: [
                `Verified (sample fitment matrix) for ${entry.year} ${entry.make} ${entry.model} (${entry.vehicleClass}).`,
                entry.notes,
              ],
              tone: 'verified',
            },
            {
              title: 'Pricing shown',
              items: targetProducts.map((p) => formatPricingBullet(p, storefront.currency)),
            },
            {
              title: 'Supplier confirmation needed',
              items: [
                harnessSku
                  ? `Final ${harnessSku} connector pinout and vehicle trim confirmation at RFQ.`
                  : 'Final vehicle connector pinout and installation confirmation at RFQ.',
              ],
            },
          ],
          citedSkus,
          isFitmentResponse: true,
          isVerifiedFitment: true,
        });
      }

      if (evalResult.status === 'not-compatible') {
        const cited = requestedProduct ? [requestedProduct] : [];
        return buildStructuredResponse({
          sections: [
            {
              title: 'Direct catalogue matches',
              items: cited.map((p) => `${p.sku} — ${p.name} (${p.category})`),
            },
            {
              title: 'Power/interface evidence',
              items: cited.map(formatPowerInterfaceBullet),
            },
            {
              title: 'Fitment status',
              items: [`Not Compatible: ${evalResult.summaryText}`],
              tone: 'warning',
            },
            {
              title: 'Pricing shown',
              items:
                cited.length > 0
                  ? cited.map((p) => formatPricingBullet(p, storefront.currency))
                  : ['Not applicable — incompatible SKU.'],
            },
            {
              title: 'Supplier confirmation needed',
              items: ['Request an alternative compatible hardware SKU from the supplier via RFQ.'],
              tone: 'warning',
            },
          ],
          citedSkus: cited.map((p) => p.sku),
          isFitmentResponse: true,
          isVerifiedFitment: false,
        });
      }

      const targetProducts = requestedProduct ? [requestedProduct] : [];
      return buildStructuredResponse({
        sections: [
          {
            title: 'Direct catalogue matches',
            items:
              targetProducts.length > 0
                ? targetProducts.map((p) => `${p.sku} — ${p.name} (${p.category})`)
                : [`Vehicle queried: ${entry.year} ${entry.make} ${entry.model} (${entry.vehicleClass})`],
          },
          {
            title: 'Power/interface evidence',
            items:
              targetProducts.length > 0
                ? targetProducts.map(formatPowerInterfaceBullet)
                : ['No hardware SKU power profile specified in query.'],
          },
          {
            title: 'Fitment status',
            items: [
              `Requires Confirmation (${entry.year} ${entry.make} ${entry.model} · ${entry.vehicleClass}): ${evalResult.summaryText}`,
            ],
            tone: 'warning',
          },
          {
            title: 'Pricing shown',
            items:
              targetProducts.length > 0
                ? targetProducts.map((p) => formatPricingBullet(p, storefront.currency))
                : [`Select a hardware SKU in the catalogue to inspect sample ${storefront.currency} pricing tiers.`],
          },
          {
            title: 'Supplier confirmation needed',
            items: [
              'Upfitter auxiliary/diagnostic pinout verification and vehicle trim review at RFQ.',
            ],
            tone: 'warning',
          },
        ],
        citedSkus: targetProducts.map((p) => p.sku),
        isFitmentResponse: true,
        isVerifiedFitment: false,
      });
    }

    const citedProducts = explicitSkus.slice(0, 3);
    const asksClass8 = CLASS_8_QUERY_PATTERN.test(query);
    return buildStructuredResponse({
      sections: [
        {
          title: 'Direct catalogue matches',
          items:
            citedProducts.length > 0
              ? citedProducts.map((p) => `${p.sku} — ${p.name} (${p.category})`)
              : ['No exact matching vehicle record found in published sample matrix.'],
        },
        {
          title: 'Power/interface evidence',
          items:
            citedProducts.length > 0
              ? [
                  ...citedProducts.map(formatPowerInterfaceBullet),
                  'Nominal voltage/interface specs do not by themselves prove compatibility with an unlisted chassis.',
                ]
              : ['Electrical compatibility cannot be verified without both a SKU and a published vehicle record.'],
        },
        {
          title: 'Fitment status',
          items: [
            asksClass8
              ? 'Class 8 fitment requires supplier confirmation.'
              : 'Requires Confirmation (missing compatibility data) — no published record exists for this vehicle in the sample matrix.',
            storefront.specAssistEscalationText,
          ],
          tone: 'warning',
        },
        {
          title: 'Pricing shown',
          items:
            citedProducts.length > 0
              ? citedProducts.map((p) => formatPricingBullet(p, storefront.currency))
              : [`Select any SKU from the catalogue to view sample ${storefront.currency} tiers.`],
        },
        {
          title: 'Supplier confirmation needed',
          items: [
            'Exact year, make, model, vehicle class, power source, and connector pinout confirmation via RFQ.',
          ],
          tone: 'warning',
        },
      ],
      citedSkus: citedProducts.map((p) => p.sku),
      isFitmentResponse: true,
      isVerifiedFitment: false,
    });
  }

  // 6. Product comparisons
  if (COMPARISON_PATTERN.test(query) || explicitSkus.length >= 2) {
    const compareResult =
      explicitSkus.length >= 2
        ? { directMatches: explicitSkus, related24vProducts: [] as CatalogProduct[] }
        : findMatchingProducts(query, catalog);
    const compareList = compareResult.directMatches.slice(0, 3);

    if (compareList.length < 2) {
      const skuList = catalog.map((p) => p.sku).join(', ');
      return buildStructuredResponse({
        sections: [
          {
            title: 'Direct catalogue matches',
            items:
              compareList.length > 0
                ? compareList.map((p) => `${p.sku} — ${p.name} (${p.category})`)
                : [`Specify at least two SKUs from ${storefront.brandName} (${skuList}) to compare.`],
          },
          {
            title: 'Supplier confirmation needed',
            items: [
              'Provide two or more SKUs or product categories; missing certifications, surge limits, and pinouts require supplier confirmation.',
            ],
            tone: 'warning',
          },
        ],
        citedSkus: compareList.map((p) => p.sku),
        isFitmentResponse: false,
      });
    }

    const fitmentInfo = buildFitmentNoteForProducts(query, compareList);
    return buildStructuredResponse({
      sections: [
        {
          title: 'Direct catalogue matches',
          items: compareList.map((p) => `${p.sku} — ${p.name} (${p.category})`),
        },
        {
          title: 'Power/interface evidence',
          items: compareList.map(formatPowerInterfaceBullet),
        },
        {
          title: 'Fitment status',
          items: fitmentInfo.items,
          tone: fitmentInfo.isWarning ? 'warning' : 'default',
        },
        {
          title: 'Pricing shown',
          items: compareList.map((p) => formatPricingBullet(p, storefront.currency)),
        },
        {
          title: 'Supplier confirmation needed',
          items: [
            ...compareList.map((p) => {
              const meta = getNormalizedProductMetadata(p);
              return `${p.sku}: ${meta.installationRequirements}`;
            }),
            'Regulatory certifications, OEM authorizations, stock lead times, and vehicle-specific pinouts require supplier confirmation at RFQ.',
          ],
          tone: 'warning',
        },
      ],
      citedSkus: compareList.map((p) => p.sku),
      isFitmentResponse: false,
    });
  }

  // 7. Missing metadata queries (stock, OEM manufacturer, wiring diagrams, environmental limits, dimensions, weight, warranty)
  const { directMatches, related24vProducts, requestedTypes } = findMatchingProducts(query, catalog);
  if (OTHER_UNAVAILABLE_META_PATTERN.test(query)) {
    const targetList = directMatches.slice(0, 2);
    return buildStructuredResponse({
      sections: [
        {
          title: 'Direct catalogue matches',
          items:
            targetList.length > 0
              ? targetList.map((p) => `${p.sku} — ${p.name} (${p.category})`)
              : [`Requested specification is not published in the ${storefront.brandName} demonstration catalogue.`],
        },
        {
          title: 'Power/interface evidence',
          items:
            targetList.length > 0
              ? targetList.map(formatPowerInterfaceBullet)
              : ['Only nominal power, interface, and ingress ratings are published in sample records.'],
        },
        {
          title: 'Fitment status',
          items:
            targetList.length > 0
              ? buildFitmentNoteForProducts(query, targetList).items
              : ['Submit exact vehicle details at RFQ for fitment review.'],
          tone: 'warning',
        },
        {
          title: 'Pricing shown',
          items:
            targetList.length > 0
              ? targetList.map((p) => formatPricingBullet(p, storefront.currency))
              : [`Select a SKU in the hardware catalogue to view sample ${storefront.currency} pricing tiers.`],
        },
        {
          title: 'Supplier confirmation needed',
          items: [
            'Unavailable in demonstration catalogue: live stock/lead times, authorized OEM manufacturer details, operating temperature range, physical dimensions/weight, warranty terms, and vehicle-specific wiring pinout diagrams.',
          ],
          tone: 'warning',
        },
      ],
      citedSkus: targetList.map((p) => p.sku),
      isFitmentResponse: false,
    });
  }

  // 8. Installation requirements queries
  if (INSTALLATION_QUERY_PATTERN.test(query) && directMatches.length > 0) {
    const targetList = directMatches.slice(0, 3);
    return buildStructuredResponse({
      sections: [
        {
          title: 'Direct catalogue matches',
          items: targetList.map((p) => `${p.sku} — ${p.name} (${p.category})`),
        },
        {
          title: 'Power/interface evidence',
          items: targetList.map((p) => {
            const meta = getNormalizedProductMetadata(p);
            return `${formatPowerInterfaceBullet(p)} · ${meta.accessoryRequirements.note}`;
          }),
        },
        {
          title: 'Fitment status',
          items: buildFitmentNoteForProducts(query, targetList).items,
          tone: 'warning',
        },
        {
          title: 'Pricing shown',
          items: targetList.map((p) => formatPricingBullet(p, storefront.currency)),
        },
        {
          title: 'Supplier confirmation needed',
          items: [
            ...targetList.map(
              (p) => `${p.sku}: ${getNormalizedProductMetadata(p).installationRequirements}`
            ),
            'Step-by-step wiring diagrams and chassis-specific connector pinouts require supplier confirmation.',
          ],
          tone: 'warning',
        },
      ],
      citedSkus: targetList.map((p) => p.sku),
      isFitmentResponse: false,
    });
  }

  // 9. Standard catalogue specification lookup (including filtered product-type queries such as dashcams)
  if (directMatches.length === 0) {
    const skuList = catalog.map((p) => p.sku).join(', ');
    const sections: SpecAssistSectionBlock[] = [
      {
        title: 'Direct catalogue matches',
        items: [`No matching hardware found in the ${storefront.brandName} demonstration catalogue.`],
      },
    ];
    if (related24vProducts.length > 0) {
      sections.push({
        title: 'Related 24V products',
        items: related24vProducts.map(
          (p) =>
            `${p.sku} — ${p.name} (${p.specs.power} · ${p.specs.interface}; ${formatProductTypeMismatchNote(p, requestedTypes)})`
        ),
        tone: 'muted',
      });
    }
    sections.push({
      title: 'Supplier confirmation needed',
      items: [
        `Ask about published SKUs (${skuList}) or submit an RFQ for uncatalogued hardware requirements.`,
      ],
      tone: 'warning',
    });

    return buildStructuredResponse({
      sections,
      citedSkus: related24vProducts.map((p) => p.sku),
      isFitmentResponse: false,
    });
  }

  const topMatches = directMatches.slice(0, 3);
  const asks24v = /\b24v\b/i.test(query);
  const asksClass8 = CLASS_8_QUERY_PATTERN.test(query);
  const fitmentInfo = buildFitmentNoteForProducts(query, topMatches);

  const powerItems = topMatches.map(formatPowerInterfaceBullet);
  if (asks24v || asksClass8) {
    powerItems.push(
      'Note: Nominal 12V/24V (or DC range) power compatibility indicates electrical supply rating only and does not by itself prove Class 8 truck or chassis fitment.'
    );
  }

  const sections: SpecAssistSectionBlock[] = [
    {
      title: 'Direct catalogue matches',
      items: topMatches.map((p) => `${p.sku} — ${p.name} (${p.category})`),
    },
  ];

  if (related24vProducts.length > 0) {
    sections.push({
      title: 'Related 24V products',
      items: related24vProducts.map(
        (p) =>
          `${p.sku} — ${p.name} (${p.specs.power} · ${p.specs.interface}; ${formatProductTypeMismatchNote(p, requestedTypes)})`
      ),
      tone: 'muted',
    });
  }

  sections.push(
    {
      title: 'Power/interface evidence',
      items: powerItems,
    },
    {
      title: 'Fitment status',
      items: fitmentInfo.items,
      tone: fitmentInfo.isWarning ? 'warning' : 'default',
    },
    {
      title: 'Pricing shown',
      items: topMatches.map((p) => formatPricingBullet(p, storefront.currency)),
    },
    {
      title: 'Supplier confirmation needed',
      items: [
        ...topMatches.map((p) => {
          const meta = getNormalizedProductMetadata(p);
          const acc = meta.accessoryRequirements.recommendedSku
            ? `Optional accessory ${meta.accessoryRequirements.recommendedSku} pinout`
            : 'No sub-harness listed';
          return `${p.sku}: ${acc}; ${meta.installationRequirements}`;
        }),
        'Certifications, operating temperature, weight/dimensions, warranty, and stock/lead times are not published in demo records and require supplier confirmation at RFQ.',
      ],
      tone: 'warning',
    }
  );

  const allCitedSkus = Array.from(
    new Set([
      ...topMatches.map((p) => p.sku),
      ...related24vProducts.map((p) => p.sku),
    ])
  );

  return buildStructuredResponse({
    sections,
    citedSkus: allCitedSkus,
    isFitmentResponse: false,
  });
}
