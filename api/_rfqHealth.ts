import { getEmailRoutingConfig } from './_rfqEmail.js';
import { isRfqTestModeEnabled } from './_rfqEmail.js';
import { getStorageBackendInfo, readAllRfqEntries } from './_rfqStore.js';
import {
  SUPPLIER_CONFIGS,
  checkSupplierConfigurationCompleteness,
  createAstrateqControlledTestSupplierConfig,
  sanitizePublicSupportPhone,
  type SupplierStorefrontId,
} from '../src/data/supplierConfig.js';

export interface HealthResult {
  httpStatus: number;
  body: Record<string, unknown>;
}

export async function processHealthRequest(query: {
  storefront?: unknown;
  mode?: unknown;
}): Promise<HealthResult> {
  const rawStorefront =
    typeof query.storefront === 'string' ? query.storefront.trim().toLowerCase() : '';
  if (rawStorefront && !(rawStorefront in SUPPLIER_CONFIGS)) {
    return {
      httpStatus: 400,
      body: {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: 'Unsupported storefront query parameter.',
      },
    };
  }

  const rawMode = typeof query.mode === 'string' ? query.mode.trim().toLowerCase() : '';
  if (rawMode && rawMode !== 'demo' && rawMode !== 'controlled-test') {
    return {
      httpStatus: 400,
      body: {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: 'Unsupported mode query parameter.',
      },
    };
  }

  const entries = await readAllRfqEntries().catch(() => []);
  const storageInfo = getStorageBackendInfo();
  const requestedStorefrontId: SupplierStorefrontId =
    rawStorefront && rawStorefront in SUPPLIER_CONFIGS
      ? (rawStorefront as SupplierStorefrontId)
      : 'astrateq';

  if (rawMode === 'controlled-test' && requestedStorefrontId !== 'astrateq') {
    return {
      httpStatus: 400,
      body: {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: 'Controlled test mode is only supported for storefront astrateq.',
      },
    };
  }

  const controlledTestDefault =
    process.env.RFQ_CONTROLLED_TEST_MODE?.trim().toLowerCase() === 'true';
  const publicTestSupportPhone = sanitizePublicSupportPhone(
    process.env.RFQ_PUBLIC_TEST_SUPPORT_PHONE
  );
  const isControlledTestActive =
    requestedStorefrontId === 'astrateq' &&
    (rawMode === 'controlled-test' || (!rawMode && controlledTestDefault));

  const replayCheckAvailable =
    isControlledTestActive &&
    isRfqTestModeEnabled() &&
    Boolean(process.env.RFQ_ADMIN_TOKEN?.trim());

  const storefrontsStatus = Object.fromEntries(
    (Object.keys(SUPPLIER_CONFIGS) as SupplierStorefrontId[]).map((id) => {
      const useControlledTestForStore =
        id === 'astrateq' &&
        (rawMode === 'controlled-test' || (!rawMode && controlledTestDefault));
      const cfg = useControlledTestForStore
        ? createAstrateqControlledTestSupplierConfig(publicTestSupportPhone)
        : SUPPLIER_CONFIGS[id];
      const readiness = checkSupplierConfigurationCompleteness(cfg);
      const routing = getEmailRoutingConfig(id, {
        rfqMode: useControlledTestForStore ? 'controlled-test' : 'demo',
      });
      return [
        id,
        {
          supplierConfigurationStatus: readiness.effectiveStatus,
          supplierPilotReady: readiness.isPilotReady,
          controlledTestMode: readiness.isControlledTest,
          prototypeTestComplete: readiness.isPrototypeTestComplete,
          routingConfigured: routing.configured,
          configuredFieldCount: readiness.configuredFieldCount,
          requiredFieldCount: readiness.requiredFieldCount,
          missingFieldKeys: readiness.missingFields.map((f) => f.key),
        },
      ];
    })
  );

  const activeStatus = storefrontsStatus[requestedStorefrontId];
  return {
    httpStatus: 200,
    body: {
      status: 'ok',
      storefrontId: requestedStorefrontId,
      persistedRfqCount: entries.length,
      supplierConfigurationStatus: activeStatus.supplierConfigurationStatus,
      supplierPilotReady: activeStatus.supplierPilotReady,
      controlledTestDefault,
      controlledTestMode: isControlledTestActive,
      replayCheckAvailable,
      prototypeTestComplete: activeStatus.prototypeTestComplete,
      publicTestSupportPhone,
      routingConfigured: activeStatus.routingConfigured,
      configuredFieldCount: activeStatus.configuredFieldCount,
      requiredFieldCount: activeStatus.requiredFieldCount,
      missingFieldKeys: activeStatus.missingFieldKeys,
      storageDurable: storageInfo.durable,
      storefronts: storefrontsStatus,
    },
  };
}
