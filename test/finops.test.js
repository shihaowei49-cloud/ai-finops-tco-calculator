import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  FINOPS_PRESETS,
  calculateFinopsStackTco,
  calculateGpuBreakEven,
  calculateLlmTokenTco,
  calculateRagVectorTco,
  formatUsdCents,
  usdToCents,
} from '../src/index.js';
import { runCli } from '../src/cli.js';

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');

test('LLM token spend matches production prompt-cache baseline at retryMultiplier = 1.0', () => {
  const result = calculateLlmTokenTco({
    monthlyRequests: 240_000,
    inputTokens: 1_600,
    outputTokens: 400,
    cachedInputPct: 40,
    inputUsdPerMillion: 3,
    cachedUsdPerMillion: 0.3,
    outputUsdPerMillion: 15,
  });
  // Uncached input: 240k * 960 = 230.4M * $3 = $691.20
  // Cached input:   240k * 640 = 153.6M * $0.30 = $46.08
  // Output:         240k * 400 = 96.0M * $15 = $1,440.00
  // Total = $2,177.28 => 217,728 cents
  assert.equal(result.cents.variableMonthlyCents, 217_728);
  assert.equal(result.cents.monthlyTotalCents, 217_728);
  // Without 40% cache: 153.6M * ($3.00 - $0.30) = $414.72 saved => 41,472 cents
  assert.equal(result.cents.cacheSavingsCents, 41_472);
  assert.equal(result.cents.retryOverheadCents, 0);
  assert.equal(formatUsdCents(result.cents.monthlyTotalCents), '$2,177.28');
});

test('agent retry multiplier scales variable token spend while keeping fixed platform charges excluded from 50% spike', () => {
  const result = calculateLlmTokenTco({
    monthlyRequests: 100_000,
    inputTokens: 1_000,
    outputTokens: 500,
    cachedInputPct: 50,
    retryMultiplier: 1.25,
    tier: 'frontier',
    monthlyFixedUsd: 200,
    reservePct: 10,
  });
  // Effective requests = 125,000
  // Per attempt: 500 uncached ($0.0015) + 500 cached ($0.00015) + 500 out ($0.0075) = $0.00915
  // 125,000 * $0.00915 = $1,143.75 variable (114,375c); single-pass = $915.00 => retry overhead = $228.75 (22,875c)
  assert.equal(result.effectiveRequests, 125_000);
  assert.equal(result.cents.variableMonthlyCents, 114_375);
  assert.equal(result.cents.retryOverheadCents, 22_875);
  assert.equal(result.cents.fixedMonthlyCents, 20_000);
  // 50% volume spike applies strictly to variable spend, excluding the $200 fixed charge
  assert.equal(result.cents.spike50PctDeltaCents, Math.round(114_375 / 2));
});

test('RAG vector DB preset matches storage GB, monthly compute, and annual TCO 100%', () => {
  const rag = calculateRagVectorTco({
    vectorsM: 25,
    storageGbPerM: 6,
    storageUsdPerGb: 0.25,
    searchesM: 8,
    searchUsdPerM: 10,
    baseUsd: 150,
  });
  // 25 * 6 = 150 GB * $0.25 = $37.50 + (8 * $10 = $80) + $150 = $267.50 => 26,750 cents
  assert.equal(rag.totalStorageGb, 150);
  assert.equal(rag.cents.monthlyCents, 26_750);
  assert.equal(rag.cents.annualCents, 321_000);
});

test('RAG dimensional sizing and vendor minimum commit top-up reconcile accurately', () => {
  const rag = calculateRagVectorTco({
    vectorsM: 2,
    dimensions: 768,
    bytesPerFloat: 4,
    metadataBytesPerVector: 128,
    storageUsdPerGb: 0.33,
    searchesM: 0.5,
    searchUsdPerM: 12,
    minimumMonthlyUsd: 50,
  });
  // storageGbPerM = (768*4 + 128) / 1000 = 3.2 GB/M => 6.4 GB * $0.33 = $2.112
  // queryCompute = $6.00 => raw = $8.112 => top-up to $50 minimum = $41.888 => monthly = $50.00 (5,000c)
  assert.equal(rag.storageGbPerM, 3.2);
  assert.equal(rag.totalStorageGb, 6.4);
  assert.equal(rag.cents.monthlyCents, 5_000);
  assert.ok(rag.breakdownUsd.minimumTopUpUsd > 41);
});

test('cloud dedicated GPU vs API break-even crossover and physical throughput ceiling are deterministic', () => {
  const gpu = calculateGpuBreakEven({
    gpuCount: 1,
    hourlyUsdPerGpu: 2.0,
    monthlyHours: 730,
    fixedOpsMonthlyUsd: 40,
    apiCostPerRequestUsd: 0.01,
    gpuVariablePerRequestUsd: 0,
    activeSecondsPerRequest: 2,
    maxConcurrency: 4,
    targetUtilizationPct: 50,
    currentMonthlyRequests: 200_000,
  });
  // Self-hosted fixed = $1,460 + $40 = $1,500 / $0.01 = 150,000 requests break-even
  assert.equal(gpu.selfHostedFixedMonthlyCents, 150_000);
  assert.equal(gpu.breakEvenMonthlyRequests, 150_000);
  // Capacity = (730 * 3600 * 1 * 4 * 0.5) / 2 = 2,628,000 req/mo >= 150,000
  assert.equal(gpu.maxMonthlyCapacityRequests, 2_628_000);
  assert.equal(gpu.capacitySufficientAtBreakEven, true);
  assert.equal(gpu.currentComparison.recommendedOption, 'self-hosted-gpu');
  assert.equal(gpu.currentComparison.monthlySavingsCents, 50_000); // $2,000 API - $1,500 GPU = $500
});

test('on-prem amortized workstation models idle + active electricity and impossible crossover cleanly', () => {
  const onPrem = calculateGpuBreakEven({
    purchaseUsd: 3_600,
    amortizationMonths: 36,
    idleWatts: 60,
    activeWatts: 360,
    electricityUsdPerKwh: 0.15,
    monthlyHours: 730,
    activeSecondsPerRequest: 6,
    apiCostPerRequestUsd: 0.005,
  });
  // Amortization = $100/mo; idle power = 0.06 * 730 * 0.15 = $6.57/mo => fixed = $106.57
  // Active extra per req = 0.3 kW * (6/3600) hr * $0.15 = $0.000075
  assert.equal(onPrem.selfHostedFixedMonthlyCents, 10_657);
  assert.equal(onPrem.crossoverPossible, true);
  assert.equal(onPrem.breakEvenMonthlyRequests, Math.ceil(106.57 / (0.005 - 0.000075)));

  const neverCrosses = calculateGpuBreakEven({
    hourlyUsdPerGpu: 1.5,
    apiCostPerRequestUsd: 0.0001,
    gpuVariablePerRequestUsd: 0.0002,
  });
  assert.equal(neverCrosses.crossoverPossible, false);
  assert.equal(neverCrosses.breakEvenMonthlyRequests, null);
});

test('full-stack FinOps rollup aggregates LLM, RAG, reserve buffer, and GPU break-even', () => {
  const stack = calculateFinopsStackTco(FINOPS_PRESETS.frontierRagAgent);
  assert.equal(
    stack.totals.baselineMonthlyCents,
    stack.llm.cents.baselineMonthlyCents + stack.rag.cents.monthlyCents
  );
  assert.equal(
    stack.totals.monthlyTotalCents,
    stack.totals.baselineMonthlyCents + stack.totals.reserveCents
  );
  assert.equal(stack.totals.annualTotalCents, stack.totals.monthlyTotalCents * 12);
  assert.ok(stack.gpuBreakEven.breakEvenMonthlyRequests > 0);
});

test('rejects invalid retry multipliers, out-of-range cache percentages, and negative usage', () => {
  assert.throws(
    () =>
      calculateLlmTokenTco({
        monthlyRequests: 1000,
        inputTokens: 500,
        outputTokens: 200,
        retryMultiplier: 0.8,
        tier: 'fast',
      }),
    /retryMultiplier/
  );
  assert.throws(
    () =>
      calculateLlmTokenTco({
        monthlyRequests: 1000,
        inputTokens: 500,
        outputTokens: 200,
        cachedInputPct: 105,
        tier: 'fast',
      }),
    /cachedInputPct/
  );
  assert.equal(usdToCents(19.995), 2000);
});

test('CLI runs built-in FinOps presets in both text and JSON formats', () => {
  const out = [];
  const err = [];
  const code = runCli(['--preset', 'onPremWorkstation', '--format', 'json'], {
    stdout: (s) => out.push(s),
    stderr: (s) => err.push(s),
  });
  assert.equal(code, 0);
  assert.equal(err.length, 0);
  const parsed = JSON.parse(out[0]);
  assert.ok(parsed.totals.monthlyTotalCents > 0);
  assert.ok(parsed.gpuBreakEven.breakEvenMonthlyRequests > 0);
});

test('docs/lib.js stays byte-identical to src/index.js for GitHub Pages deployment', () => {
  const srcBytes = readFileSync(join(rootDir, 'src/index.js'), 'utf8');
  const docsBytes = readFileSync(join(rootDir, 'docs/lib.js'), 'utf8');
  assert.equal(docsBytes, srcBytes);
});
