/*
MIT License — Copyright (c) 2026 BudgetHub Contributors
Deterministic AI & Cloud FinOps TCO calculator: LLM tokens, RAG vector DB, and GPU break-even.
*/

export const REFERENCE_LLM_TIERS = Object.freeze({
  frontier: Object.freeze({
    inputUsdPerMillion: 3,
    cachedUsdPerMillion: 0.3,
    outputUsdPerMillion: 15,
    usdPerSession: 0,
  }),
  fast: Object.freeze({
    inputUsdPerMillion: 0.5,
    cachedUsdPerMillion: 0.05,
    outputUsdPerMillion: 2,
    usdPerSession: 0,
  }),
  voice: Object.freeze({
    inputUsdPerMillion: 1,
    cachedUsdPerMillion: 0.25,
    outputUsdPerMillion: 4,
    usdPerSession: 0.06,
  }),
});

function ensureObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label} must be a plain object.`);
  }
  return value;
}

function nonNegativeNumber(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be a finite nonnegative number.`);
  }
  return value;
}

function positiveNumber(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${label} must be a finite positive number.`);
  }
  return value;
}

function percentage(value, label) {
  const n = nonNegativeNumber(value, label);
  if (n > 100) throw new RangeError(`${label} must be between 0 and 100.`);
  return n;
}

export function usdToCents(usd) {
  if (typeof usd !== 'number' || !Number.isFinite(usd)) {
    throw new RangeError('USD amount must be a finite number.');
  }
  const sign = usd < 0 ? -1 : 1;
  const cents = Math.abs(usd) * 100;
  return sign * Math.round(cents * (1 + Number.EPSILON));
}

export function formatUsdCents(cents) {
  if (!Number.isSafeInteger(cents)) throw new RangeError('cents must be a safe integer.');
  const negative = cents < 0;
  const abs = BigInt(Math.abs(cents));
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const frac = String(abs % 100n).padStart(2, '0');
  return `${negative ? '-' : ''}$${whole}.${frac}`;
}

function resolveTokenRates(input) {
  const tierDefaults = input.tier
    ? REFERENCE_LLM_TIERS[input.tier] ??
      (() => {
        throw new RangeError(`Unknown tier "${input.tier}".`);
      })()
    : null;

  return {
    inputUsdPerMillion: nonNegativeNumber(
      input.inputUsdPerMillion ?? tierDefaults?.inputUsdPerMillion,
      'inputUsdPerMillion'
    ),
    cachedUsdPerMillion: nonNegativeNumber(
      input.cachedUsdPerMillion ?? tierDefaults?.cachedUsdPerMillion ?? 0,
      'cachedUsdPerMillion'
    ),
    outputUsdPerMillion: nonNegativeNumber(
      input.outputUsdPerMillion ?? tierDefaults?.outputUsdPerMillion,
      'outputUsdPerMillion'
    ),
    usdPerSession: nonNegativeNumber(
      input.usdPerSession ?? tierDefaults?.usdPerSession ?? 0,
      'usdPerSession'
    ),
  };
}

function singleAttemptTokenUsd(inputTokens, outputTokens, cachedInputPct, rates) {
  const cachedTokens = (inputTokens * cachedInputPct) / 100;
  const uncachedTokens = inputTokens - cachedTokens;
  const uncachedInputUsd = (uncachedTokens * rates.inputUsdPerMillion) / 1_000_000;
  const cachedInputUsd = (cachedTokens * rates.cachedUsdPerMillion) / 1_000_000;
  const outputUsd = (outputTokens * rates.outputUsdPerMillion) / 1_000_000;
  return {
    uncachedTokens,
    cachedTokens,
    uncachedInputUsd,
    cachedInputUsd,
    outputUsd,
    totalAttemptUsd: uncachedInputUsd + cachedInputUsd + outputUsd + rates.usdPerSession,
  };
}

export function calculateLlmTokenTco(input) {
  ensureObject(input, 'LLM input');
  const monthlyRequests = nonNegativeNumber(input.monthlyRequests, 'monthlyRequests');
  const inputTokens = nonNegativeNumber(input.inputTokens, 'inputTokens');
  const outputTokens = nonNegativeNumber(input.outputTokens, 'outputTokens');
  const cachedInputPct = percentage(input.cachedInputPct ?? 0, 'cachedInputPct');
  const retryMultiplier = nonNegativeNumber(input.retryMultiplier ?? 1, 'retryMultiplier');
  if (retryMultiplier < 1) {
    throw new RangeError('retryMultiplier must be >= 1.0.');
  }
  const monthlyFixedUsd = nonNegativeNumber(input.monthlyFixedUsd ?? 0, 'monthlyFixedUsd');
  const reservePct = percentage(input.reservePct ?? 0, 'reservePct');
  const rates = resolveTokenRates(input);

  const effectiveRequests = monthlyRequests * retryMultiplier;
  const perAttempt = singleAttemptTokenUsd(inputTokens, outputTokens, cachedInputPct, rates);
  const uncachedAttemptNoCache = singleAttemptTokenUsd(inputTokens, outputTokens, 0, rates);

  const uncachedInputUsd = effectiveRequests * perAttempt.uncachedInputUsd;
  const cachedInputUsd = effectiveRequests * perAttempt.cachedInputUsd;
  const outputUsd = effectiveRequests * perAttempt.outputUsd;
  const sessionUsd = effectiveRequests * rates.usdPerSession;

  const variableMonthlyUsd = uncachedInputUsd + cachedInputUsd + outputUsd + sessionUsd;
  const noCacheVariableUsd = effectiveRequests * uncachedAttemptNoCache.totalAttemptUsd;
  const singlePassVariableUsd = monthlyRequests * perAttempt.totalAttemptUsd;

  const cacheSavingsUsd = Math.max(0, noCacheVariableUsd - variableMonthlyUsd);
  const retryOverheadUsd = Math.max(0, variableMonthlyUsd - singlePassVariableUsd);

  const baselineMonthlyUsd = variableMonthlyUsd + monthlyFixedUsd;
  const reserveUsd = (baselineMonthlyUsd * reservePct) / 100;
  const totalMonthlyUsd = baselineMonthlyUsd + reserveUsd;

  const variableMonthlyCents = usdToCents(variableMonthlyUsd);
  const fixedMonthlyCents = usdToCents(monthlyFixedUsd);
  const baselineMonthlyCents = usdToCents(baselineMonthlyUsd);
  const reserveCents = usdToCents(reserveUsd);
  const monthlyTotalCents = baselineMonthlyCents + reserveCents;

  return {
    effectiveRequests,
    tokens: {
      totalInputTokens: effectiveRequests * inputTokens,
      uncachedInputTokens: effectiveRequests * perAttempt.uncachedTokens,
      cachedInputTokens: effectiveRequests * perAttempt.cachedTokens,
      totalOutputTokens: effectiveRequests * outputTokens,
    },
    breakdownUsd: {
      uncachedInputUsd,
      cachedInputUsd,
      outputUsd,
      sessionUsd,
      variableMonthlyUsd,
      monthlyFixedUsd,
      cacheSavingsUsd,
      retryOverheadUsd,
      reserveUsd,
      totalMonthlyUsd,
    },
    cents: {
      variableMonthlyCents,
      fixedMonthlyCents,
      baselineMonthlyCents,
      reserveCents,
      monthlyTotalCents,
      annualTotalCents: monthlyTotalCents * 12,
      spike50PctDeltaCents: Math.round(variableMonthlyCents / 2),
      cacheSavingsCents: usdToCents(cacheSavingsUsd),
      retryOverheadCents: usdToCents(retryOverheadUsd),
      perThousandRequestsCents:
        monthlyRequests > 0 ? usdToCents((totalMonthlyUsd * 1_000) / monthlyRequests) : null,
    },
    costPerUserRequestUsd: perAttempt.totalAttemptUsd * retryMultiplier,
  };
}

export function calculateRagVectorTco(input) {
  ensureObject(input, 'RAG Vector DB input');
  const vectorsM = nonNegativeNumber(input.vectorsM, 'vectorsM');
  let storageGbPerM;
  if (input.storageGbPerM != null) {
    storageGbPerM = nonNegativeNumber(input.storageGbPerM, 'storageGbPerM');
  } else if (input.dimensions != null) {
    const dimensions = positiveNumber(input.dimensions, 'dimensions');
    const bytesPerFloat = positiveNumber(input.bytesPerFloat ?? 4, 'bytesPerFloat');
    const metadataBytes = nonNegativeNumber(input.metadataBytesPerVector ?? 128, 'metadataBytesPerVector');
    const indexOverhead = positiveNumber(input.indexOverheadMultiplier ?? 1, 'indexOverheadMultiplier');
    storageGbPerM = ((dimensions * bytesPerFloat + metadataBytes) * indexOverhead) / 1_000;
  } else {
    storageGbPerM = 6;
  }

  const storageUsdPerGb = nonNegativeNumber(input.storageUsdPerGb, 'storageUsdPerGb');
  const searchesM = nonNegativeNumber(input.searchesM, 'searchesM');
  const searchUsdPerM = nonNegativeNumber(input.searchUsdPerM, 'searchUsdPerM');
  const queryEmbeddingUsdPerM = nonNegativeNumber(input.queryEmbeddingUsdPerM ?? 0, 'queryEmbeddingUsdPerM');
  const baseUsd = nonNegativeNumber(input.baseUsd ?? 0, 'baseUsd');
  const minimumMonthlyUsd = nonNegativeNumber(input.minimumMonthlyUsd ?? 0, 'minimumMonthlyUsd');

  const totalStorageGb = vectorsM * storageGbPerM;
  const storageUsd = totalStorageGb * storageUsdPerGb;
  const queryComputeUsd = searchesM * searchUsdPerM;
  const queryEmbeddingUsd = searchesM * queryEmbeddingUsdPerM;

  const rawUsagePlusBaseUsd = storageUsd + queryComputeUsd + queryEmbeddingUsd + baseUsd;
  const minimumTopUpUsd = Math.max(0, minimumMonthlyUsd - rawUsagePlusBaseUsd);
  const monthlyUsd = rawUsagePlusBaseUsd + minimumTopUpUsd;

  const fixedUsd = storageUsd + baseUsd + Math.max(0, minimumMonthlyUsd - (storageUsd + baseUsd));
  const variableUsd = Math.max(0, monthlyUsd - fixedUsd);
  const monthlyCents = usdToCents(monthlyUsd);
  const fixedMonthlyCents = Math.min(monthlyCents, usdToCents(fixedUsd));
  const variableMonthlyCents = monthlyCents - fixedMonthlyCents;

  return {
    storageGbPerM,
    totalStorageGb,
    breakdownUsd: {
      storageUsd,
      queryComputeUsd,
      queryEmbeddingUsd,
      baseUsd,
      minimumTopUpUsd,
      monthlyUsd,
      annualUsd: monthlyUsd * 12,
    },
    cents: {
      fixedMonthlyCents,
      variableMonthlyCents,
      monthlyCents,
      annualCents: monthlyCents * 12,
      spike50PctDeltaCents: Math.round(variableMonthlyCents / 2),
      perMillionSearchesCents: searchesM > 0 ? usdToCents(monthlyUsd / searchesM) : null,
    },
  };
}

export function calculateGpuBreakEven(input) {
  ensureObject(input, 'GPU break-even input');
  const monthlyHours = positiveNumber(input.monthlyHours ?? 730, 'monthlyHours');
  const gpuCount = positiveNumber(input.gpuCount ?? 1, 'gpuCount');
  if (!Number.isInteger(gpuCount)) throw new RangeError('gpuCount must be a positive integer.');
  const fixedOpsMonthlyUsd = nonNegativeNumber(input.fixedOpsMonthlyUsd ?? 0, 'fixedOpsMonthlyUsd');
  const apiFixedMonthlyUsd = nonNegativeNumber(input.apiFixedMonthlyUsd ?? 0, 'apiFixedMonthlyUsd');

  let apiCostPerRequestUsd;
  if (input.apiCostPerRequestUsd != null) {
    apiCostPerRequestUsd = nonNegativeNumber(input.apiCostPerRequestUsd, 'apiCostPerRequestUsd');
  } else if (input.llm) {
    const sampleLlm = calculateLlmTokenTco({ ...input.llm, monthlyRequests: 1, monthlyFixedUsd: 0, reservePct: 0 });
    apiCostPerRequestUsd = sampleLlm.costPerUserRequestUsd;
  } else {
    throw new TypeError('Provide apiCostPerRequestUsd or an llm token profile.');
  }

  let baseGpuReplicaFixedUsd;
  let gpuVariablePerRequestUsd = nonNegativeNumber(
    input.gpuVariablePerRequestUsd ?? 0,
    'gpuVariablePerRequestUsd'
  );

  if (input.hourlyUsdPerGpu != null) {
    const hourlyUsdPerGpu = nonNegativeNumber(input.hourlyUsdPerGpu, 'hourlyUsdPerGpu');
    baseGpuReplicaFixedUsd = gpuCount * hourlyUsdPerGpu * monthlyHours;
  } else if (input.purchaseUsd != null) {
    const purchaseUsd = nonNegativeNumber(input.purchaseUsd, 'purchaseUsd');
    const amortizationMonths = positiveNumber(input.amortizationMonths ?? 36, 'amortizationMonths');
    const electricityUsdPerKwh = nonNegativeNumber(input.electricityUsdPerKwh ?? 0.15, 'electricityUsdPerKwh');
    const idleWatts = nonNegativeNumber(input.idleWatts ?? 60, 'idleWatts');
    const activeWatts = nonNegativeNumber(input.activeWatts ?? 360, 'activeWatts');
    if (activeWatts < idleWatts) {
      throw new RangeError('activeWatts must be >= idleWatts.');
    }
    const activeSeconds = nonNegativeNumber(input.activeSecondsPerRequest ?? 0, 'activeSecondsPerRequest');
    const idleMonthlyUsd = (idleWatts / 1_000) * monthlyHours * electricityUsdPerKwh;
    baseGpuReplicaFixedUsd = gpuCount * (purchaseUsd / amortizationMonths + idleMonthlyUsd);
    const extraKwhPerReq = ((activeWatts - idleWatts) / 1_000) * (activeSeconds / 3_600);
    gpuVariablePerRequestUsd += extraKwhPerReq * electricityUsdPerKwh;
  } else {
    throw new TypeError('Provide hourlyUsdPerGpu (cloud GPU) or purchaseUsd (amortized on-prem GPU).');
  }

  const selfHostedFixedMonthlyUsd = baseGpuReplicaFixedUsd + fixedOpsMonthlyUsd;
  const netSavingsPerRequestUsd = apiCostPerRequestUsd - gpuVariablePerRequestUsd;
  const crossoverPossible = netSavingsPerRequestUsd > 0;
  const netFixedDeltaUsd = selfHostedFixedMonthlyUsd - apiFixedMonthlyUsd;

  const breakEvenMonthlyRequests = !crossoverPossible
    ? null
    : netFixedDeltaUsd <= 0
      ? 0
      : Math.ceil(netFixedDeltaUsd / netSavingsPerRequestUsd);

  let maxMonthlyCapacityRequests = null;
  let capacitySufficientAtBreakEven = null;
  if (input.activeSecondsPerRequest != null && input.activeSecondsPerRequest > 0) {
    const activeSeconds = positiveNumber(input.activeSecondsPerRequest, 'activeSecondsPerRequest');
    const maxConcurrency = positiveNumber(input.maxConcurrency ?? 1, 'maxConcurrency');
    const targetUtilizationPct = percentage(input.targetUtilizationPct ?? 70, 'targetUtilizationPct');
    if (targetUtilizationPct === 0) throw new RangeError('targetUtilizationPct must be > 0.');
    maxMonthlyCapacityRequests = Math.floor(
      (monthlyHours * 3_600 * gpuCount * maxConcurrency * (targetUtilizationPct / 100)) / activeSeconds
    );
    capacitySufficientAtBreakEven =
      breakEvenMonthlyRequests !== null && maxMonthlyCapacityRequests >= breakEvenMonthlyRequests;
  }

  let currentComparison = null;
  if (input.currentMonthlyRequests != null) {
    const volume = nonNegativeNumber(input.currentMonthlyRequests, 'currentMonthlyRequests');
    const autoScale = input.autoScaleReplicas === true;
    const replicaGroups =
      autoScale && maxMonthlyCapacityRequests && maxMonthlyCapacityRequests > 0 && volume > 0
        ? Math.max(1, Math.ceil(volume / maxMonthlyCapacityRequests))
        : 1;

    const apiMonthlyUsd = apiFixedMonthlyUsd + volume * apiCostPerRequestUsd;
    const selfHostedMonthlyUsd =
      replicaGroups * baseGpuReplicaFixedUsd + fixedOpsMonthlyUsd + volume * gpuVariablePerRequestUsd;

    const apiMonthlyCents = usdToCents(apiMonthlyUsd);
    const selfHostedMonthlyCents = usdToCents(selfHostedMonthlyUsd);
    const monthlySavingsCents = apiMonthlyCents - selfHostedMonthlyCents;

    currentComparison = {
      monthlyRequests: volume,
      replicaGroups,
      withinSingleClusterCapacity:
        maxMonthlyCapacityRequests === null ? true : volume <= maxMonthlyCapacityRequests,
      apiMonthlyCents,
      selfHostedMonthlyCents,
      monthlySavingsCents,
      recommendedOption: selfHostedMonthlyCents < apiMonthlyCents ? 'self-hosted-gpu' : 'cloud-api',
    };
  }

  return {
    apiCostPerRequestUsd,
    gpuVariablePerRequestUsd,
    selfHostedFixedMonthlyUsd,
    selfHostedFixedMonthlyCents: usdToCents(selfHostedFixedMonthlyUsd),
    crossoverPossible,
    breakEvenMonthlyRequests,
    maxMonthlyCapacityRequests,
    capacitySufficientAtBreakEven,
    currentComparison,
  };
}

export function calculateFinopsStackTco({ llm, rag = null, gpu = null, reservePct = 0 } = {}) {
  const safeReserve = percentage(reservePct, 'reservePct');
  const llmResult = calculateLlmTokenTco({ ...ensureObject(llm, 'llm'), reservePct: 0 });
  const ragResult = rag ? calculateRagVectorTco(rag) : null;
  const gpuResult = gpu
    ? calculateGpuBreakEven({
        ...gpu,
        llm: gpu.llm ?? llm,
        currentMonthlyRequests: gpu.currentMonthlyRequests ?? llm.monthlyRequests,
      })
    : null;

  const fixedMonthlyCents =
    llmResult.cents.fixedMonthlyCents + (ragResult ? ragResult.cents.fixedMonthlyCents : 0);
  const variableMonthlyCents =
    llmResult.cents.variableMonthlyCents + (ragResult ? ragResult.cents.variableMonthlyCents : 0);
  const baselineMonthlyCents = fixedMonthlyCents + variableMonthlyCents;
  const reserveCents = Math.round((baselineMonthlyCents * safeReserve) / 100);
  const monthlyTotalCents = baselineMonthlyCents + reserveCents;

  return {
    llm: llmResult,
    rag: ragResult,
    gpuBreakEven: gpuResult,
    totals: {
      fixedMonthlyCents,
      variableMonthlyCents,
      baselineMonthlyCents,
      reservePct: safeReserve,
      reserveCents,
      monthlyTotalCents,
      annualTotalCents: monthlyTotalCents * 12,
      spike50PctDeltaCents: Math.round(variableMonthlyCents / 2),
      cacheSavingsCents: llmResult.cents.cacheSavingsCents,
      retryOverheadCents: llmResult.cents.retryOverheadCents,
    },
  };
}

export const FINOPS_PRESETS = Object.freeze({
  frontierRagAgent: Object.freeze({
    name: 'Frontier RAG Research Agent',
    reservePct: 15,
    llm: Object.freeze({
      monthlyRequests: 240_000,
      inputTokens: 1_600,
      outputTokens: 400,
      cachedInputPct: 40,
      retryMultiplier: 1.2,
      inputUsdPerMillion: 3,
      cachedUsdPerMillion: 0.3,
      outputUsdPerMillion: 15,
      monthlyFixedUsd: 150,
    }),
    rag: Object.freeze({
      vectorsM: 25,
      storageGbPerM: 6,
      storageUsdPerGb: 0.25,
      searchesM: 8,
      searchUsdPerM: 10,
      baseUsd: 150,
    }),
    gpu: Object.freeze({
      gpuCount: 2,
      hourlyUsdPerGpu: 2.1,
      monthlyHours: 730,
      fixedOpsMonthlyUsd: 200,
      activeSecondsPerRequest: 1.8,
      maxConcurrency: 8,
      targetUtilizationPct: 70,
    }),
  }),
  onPremWorkstation: Object.freeze({
    name: 'RTX 5090 On-Prem vs Fast Cloud API',
    reservePct: 10,
    llm: Object.freeze({
      monthlyRequests: 180_000,
      inputTokens: 2_000,
      outputTokens: 500,
      cachedInputPct: 25,
      retryMultiplier: 1.1,
      inputUsdPerMillion: 0.75,
      cachedUsdPerMillion: 0.15,
      outputUsdPerMillion: 4.5,
      monthlyFixedUsd: 0,
    }),
    rag: Object.freeze({
      vectorsM: 5,
      dimensions: 768,
      storageUsdPerGb: 0.33,
      searchesM: 1.5,
      searchUsdPerM: 8,
      minimumMonthlyUsd: 50,
    }),
    gpu: Object.freeze({
      gpuCount: 1,
      purchaseUsd: 3_000,
      amortizationMonths: 36,
      idleWatts: 60,
      activeWatts: 360,
      electricityUsdPerKwh: 0.15,
      activeSecondsPerRequest: 4,
      maxConcurrency: 4,
      targetUtilizationPct: 65,
    }),
  }),
});
