import {
  FINOPS_PRESETS,
  calculateFinopsStackTco,
  calculateGpuBreakEven,
  formatUsdCents,
} from './lib.js';

const form = document.querySelector('#finops-form');
const formError = document.querySelector('#form-error');
const kMonthly = document.querySelector('#k-monthly');
const kAnnual = document.querySelector('#k-annual');
const kCache = document.querySelector('#k-cache');
const kBreakeven = document.querySelector('#k-breakeven');
const tcoLedger = document.querySelector('#tco-ledger');
const gpuCallout = document.querySelector('#gpu-callout');
const sensitivityRows = document.querySelector('#sensitivity-rows');

const FAST_HIGH_VOLUME = {
  reservePct: 10,
  llm: {
    monthlyRequests: 1_200_000,
    inputTokens: 1_400,
    outputTokens: 350,
    cachedInputPct: 50,
    retryMultiplier: 1.1,
    inputUsdPerMillion: 0.5,
    cachedUsdPerMillion: 0.05,
    outputUsdPerMillion: 2.0,
    monthlyFixedUsd: 0,
  },
  rag: {
    vectorsM: 12,
    storageGbPerM: 6,
    storageUsdPerGb: 0.25,
    searchesM: 15,
    searchUsdPerM: 8,
    baseUsd: 100,
  },
  gpu: {
    gpuCount: 1,
    hourlyUsdPerGpu: 1.35,
    fixedOpsMonthlyUsd: 150,
    activeSecondsPerRequest: 0.9,
    maxConcurrency: 12,
  },
};

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function setInputs(preset) {
  document.querySelector('#l-requests').value = preset.llm.monthlyRequests;
  document.querySelector('#l-in-tok').value = preset.llm.inputTokens;
  document.querySelector('#l-out-tok').value = preset.llm.outputTokens;
  document.querySelector('#l-cache-pct').value = preset.llm.cachedInputPct;
  document.querySelector('#l-retry').value = preset.llm.retryMultiplier;
  document.querySelector('#l-reserve').value = preset.reservePct;
  document.querySelector('#l-rate-in').value = preset.llm.inputUsdPerMillion;
  document.querySelector('#l-rate-cache').value = preset.llm.cachedUsdPerMillion;
  document.querySelector('#l-rate-out').value = preset.llm.outputUsdPerMillion;

  document.querySelector('#r-vectors').value = preset.rag.vectorsM;
  document.querySelector('#r-gb-per-m').value = preset.rag.storageGbPerM;
  document.querySelector('#r-storage-usd').value = preset.rag.storageUsdPerGb;
  document.querySelector('#r-searches').value = preset.rag.searchesM;
  document.querySelector('#r-search-usd').value = preset.rag.searchUsdPerM;
  document.querySelector('#r-base-usd').value = preset.rag.baseUsd;

  document.querySelector('#g-count').value = preset.gpu.gpuCount;
  document.querySelector('#g-hourly').value = preset.gpu.hourlyUsdPerGpu;
  document.querySelector('#g-ops').value = preset.gpu.fixedOpsMonthlyUsd;
  document.querySelector('#g-latency').value = preset.gpu.activeSecondsPerRequest;
  document.querySelector('#g-concurrency').value = preset.gpu.maxConcurrency;
  recalculate();
}

function num(selector) {
  return Number(document.querySelector(selector).value);
}

function addLedgerRow(label, value, highlight = false) {
  const row = el('div', undefined, highlight ? 'ledger-row highlight' : 'ledger-row');
  row.append(el('span', label), el('span', value, 'mono'));
  tcoLedger.append(row);
}

function recalculate() {
  try {
    const stackInput = {
      reservePct: num('#l-reserve'),
      llm: {
        monthlyRequests: num('#l-requests'),
        inputTokens: num('#l-in-tok'),
        outputTokens: num('#l-out-tok'),
        cachedInputPct: num('#l-cache-pct'),
        retryMultiplier: num('#l-retry'),
        inputUsdPerMillion: num('#l-rate-in'),
        cachedUsdPerMillion: num('#l-rate-cache'),
        outputUsdPerMillion: num('#l-rate-out'),
        monthlyFixedUsd: 0,
      },
      rag: {
        vectorsM: num('#r-vectors'),
        storageGbPerM: num('#r-gb-per-m'),
        storageUsdPerGb: num('#r-storage-usd'),
        searchesM: num('#r-searches'),
        searchUsdPerM: num('#r-search-usd'),
        baseUsd: num('#r-base-usd'),
      },
      gpu: {
        gpuCount: num('#g-count'),
        hourlyUsdPerGpu: num('#g-hourly'),
        fixedOpsMonthlyUsd: num('#g-ops'),
        activeSecondsPerRequest: num('#g-latency'),
        maxConcurrency: num('#g-concurrency'),
        targetUtilizationPct: 70,
        autoScaleReplicas: true,
      },
    };

    const report = calculateFinopsStackTco(stackInput);
    const { llm, rag, gpuBreakEven, totals } = report;

    kMonthly.textContent = formatUsdCents(totals.monthlyTotalCents);
    kAnnual.textContent = formatUsdCents(totals.annualTotalCents);
    kCache.textContent = formatUsdCents(totals.cacheSavingsCents);
    kBreakeven.textContent =
      gpuBreakEven.breakEvenMonthlyRequests === null
        ? 'API Always Lower'
        : `${gpuBreakEven.breakEvenMonthlyRequests.toLocaleString('en-US')} req`;

    tcoLedger.replaceChildren();
    addLedgerRow(
      `Effective Monthly LLM Attempts (${stackInput.llm.retryMultiplier}x retry)`,
      `${Math.round(llm.effectiveRequests).toLocaleString('en-US')} attempts`
    );
    addLedgerRow('LLM Variable Token Spend', formatUsdCents(llm.cents.variableMonthlyCents));
    addLedgerRow('Agent Retry Overhead Tax', formatUsdCents(totals.retryOverheadCents));
    addLedgerRow(
      `RAG Vector DB (${rag.totalStorageGb.toFixed(1)} GB + ${stackInput.rag.searchesM}M queries)`,
      formatUsdCents(rag.cents.monthlyCents)
    );
    addLedgerRow('Baseline Monthly Run Rate', formatUsdCents(totals.baselineMonthlyCents));
    addLedgerRow('+50% Traffic Spike Delta (Excl. Fixed)', `+${formatUsdCents(totals.spike50PctDeltaCents)}`);
    addLedgerRow(`Contingency Reserve (${totals.reservePct}%)`, formatUsdCents(totals.reserveCents));
    addLedgerRow('Monthly Total FinOps Budget', formatUsdCents(totals.monthlyTotalCents), true);

    gpuCallout.replaceChildren();
    const capMsg =
      gpuBreakEven.maxMonthlyCapacityRequests !== null
        ? ` Single-cluster 70% utilization ceiling: ${gpuBreakEven.maxMonthlyCapacityRequests.toLocaleString('en-US')} req/mo (${gpuBreakEven.capacitySufficientAtBreakEven ? 'sufficient at crossover' : 'requires additional replicas before crossover'}).`
        : '';
    const cmp = gpuBreakEven.currentComparison;
    gpuCallout.textContent = `Self-Hosted GPU Fixed Baseline: ${formatUsdCents(gpuBreakEven.selfHostedFixedMonthlyCents)}/mo. At ${cmp.monthlyRequests.toLocaleString('en-US')} req/mo, Cloud API costs ${formatUsdCents(cmp.apiMonthlyCents)} vs. Self-Hosted GPU ${formatUsdCents(cmp.selfHostedMonthlyCents)} (${cmp.replicaGroups}x cluster) — Recommended: ${cmp.recommendedOption}.${capMsg}`;

    sensitivityRows.replaceChildren();
    const baseVol = Math.max(10_000, stackInput.llm.monthlyRequests || 100_000);
    for (const mult of [0.5, 1, 2, 4]) {
      const vol = Math.round(baseVol * mult);
      const point = calculateGpuBreakEven({
        ...stackInput.gpu,
        llm: stackInput.llm,
        currentMonthlyRequests: vol,
      }).currentComparison;
      const tr = document.createElement('tr');
      tr.append(
        el('td', vol.toLocaleString('en-US'), 'mono'),
        el('td', formatUsdCents(point.apiMonthlyCents), 'mono'),
        el('td', `${formatUsdCents(point.selfHostedMonthlyCents)} (${point.replicaGroups}x)`, 'mono'),
        el('td', point.recommendedOption, 'mono')
      );
      sensitivityRows.append(tr);
    }

    formError.hidden = true;
  } catch (err) {
    formError.textContent = err.message;
    formError.hidden = false;
  }
}

form.addEventListener('input', recalculate);
document.querySelector('#btn-frontier').addEventListener('click', () => setInputs(FINOPS_PRESETS.frontierRagAgent));
document.querySelector('#btn-fast').addEventListener('click', () => setInputs(FAST_HIGH_VOLUME));

setInputs(FINOPS_PRESETS.frontierRagAgent);
