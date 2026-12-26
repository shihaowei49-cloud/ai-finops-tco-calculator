# AI FinOps TCO Calculator

Zero-dependency Node.js ES module and CLI for deterministic **AI & Cloud FinOps Total Cost of Ownership (TCO)** modeling. It unifies LLM input/output/cached-input token economics (including prompt-cache hit rates and agentic retry multipliers), RAG vector database storage and query compute TCO, and self-hosted GPU vs. cloud API monthly break-even crossover analysis.

For multi-workload CFO scenario planning, Excel workbook exports, and vendor pricing benchmarks, open [BudgetHub](https://budgethub.aldersuite.com/), the [AI Token Cost Calculator](https://budgethub.aldersuite.com/tools/ai-token-cost-calculator), or the [RAG Vector DB TCO Calculator](https://budgethub.aldersuite.com/tools/rag-vector-db-tco-calculator).

## Capabilities

- **LLM Token Spend + Prompt Cache & Agent Retry Tax**: Separates uncached input, cached input (`cachedInputPct`), and output token spend across base traffic amplified by agentic tool-retry / reflection loops (`retryMultiplier >= 1.0`), isolating both prompt-cache savings and retry overhead.
- **50% Volume Spike Stress Test**: Follows FinOps separation of fixed vs. variable run-rate commitments so flat platform charges stay excluded from traffic-spike deltas.
- **RAG Vector DB Storage + Query Compute TCO**: Models vector footprint from direct `storageGbPerM` or embedding `dimensions` + metadata bytes, query compute per million searches, optional query-embedding API spend, and vendor minimum monthly commit top-ups.
- **Self-Hosted GPU vs. Cloud API Break-Even Crossover**: Supports both dedicated hourly cloud GPUs (`gpuCount * hourlyUsdPerGpu * 730`) and amortized on-prem hardware (`purchaseUsd / amortizationMonths` + idle/active wattage electricity), computing the exact monthly break-even request crossover AND verifying physical GPU throughput capacity (`maxMonthlyCapacityRequests`).

## Quick Start (ESM)

Requires Node.js 20+ (zero dependencies; runs identically in Node.js and modern browsers).

```js
import {
  calculateFinopsStackTco,
  formatUsdCents,
} from './src/index.js';

const report = calculateFinopsStackTco({
  reservePct: 15,
  llm: {
    monthlyRequests: 240_000,
    inputTokens: 1_600,
    outputTokens: 400,
    cachedInputPct: 40,
    retryMultiplier: 1.2,
    inputUsdPerMillion: 3,
    cachedUsdPerMillion: 0.3,
    outputUsdPerMillion: 15,
    monthlyFixedUsd: 150,
  },
  rag: {
    vectorsM: 25,
    storageGbPerM: 6,
    storageUsdPerGb: 0.25,
    searchesM: 8,
    searchUsdPerM: 10,
    baseUsd: 150,
  },
  gpu: {
    gpuCount: 2,
    hourlyUsdPerGpu: 2.1,
    fixedOpsMonthlyUsd: 200,
    activeSecondsPerRequest: 1.8,
    maxConcurrency: 8,
    targetUtilizationPct: 70,
  },
});

console.log(formatUsdCents(report.totals.monthlyTotalCents)); // "$3,484.78"
console.log(report.gpuBreakEven.breakEvenMonthlyRequests); // 300008
```

## CLI Usage

```bash
node ./src/cli.js --sample
node ./src/cli.js --preset onPremWorkstation
node ./src/cli.js ./finops-stack.json --format json
```

## Interactive Browser FinOps Workbench (`docs/`)

The `docs/` directory includes a zero-dependency client-side FinOps TCO workbench ready for GitHub Pages (`/docs` folder with `.nojekyll`). Serve `docs/` with any local HTTP server to interactively model prompt-cache hit rates, agent retry multipliers, RAG vector growth, and GPU crossover points.

## Tests

```bash
npm test
```

## Production Workbenches

<ul>
  <li><a href="https://budgethub.aldersuite.com/">BudgetHub — AI &amp; Cloud Infrastructure FinOps Planning Suite</a></li>
  <li><a href="https://budgethub.aldersuite.com/tools/ai-token-cost-calculator">AI Token Cost &amp; Prompt Cache Calculator</a></li>
  <li><a href="https://budgethub.aldersuite.com/tools/rag-vector-db-tco-calculator">RAG Vector Database Storage &amp; Query TCO Calculator</a></li>
</ul>

## License

[MIT](./LICENSE)
