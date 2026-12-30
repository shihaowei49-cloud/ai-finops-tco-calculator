#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  CI_RUNNER_PRESET,
  FINOPS_PRESETS,
  calculateFinopsStackTco,
  calculateGithubActionsRunnerMatrix,
  formatUsdCents,
} from './index.js';

const HELP_TEXT = `Usage: ai-finops-tco [stack.json] [options]

Options:
  --sample           Run the built-in Frontier RAG Research Agent preset
  --preset <name>    Run a built-in preset: "frontierRagAgent", "onPremWorkstation", or "ci-runners"
  --format <fmt>     Output format: "text" (default) or "json"
  -h, --help         Show this help message
`;

export function formatFinopsText(report) {
  const { totals, llm, rag, gpuBreakEven } = report;
  const lines = [
    `AI & Cloud FinOps Stack TCO`,
    `  LLM Token Spend (eff. ${Math.round(llm.effectiveRequests).toLocaleString('en-US')} req/mo): ${formatUsdCents(llm.cents.baselineMonthlyCents)}`,
    `    Prompt-Cache Savings: ${formatUsdCents(totals.cacheSavingsCents)}  |  Agent Retry Tax: ${formatUsdCents(totals.retryOverheadCents)}`,
  ];
  if (rag) {
    lines.push(
      `  RAG Vector DB (${rag.totalStorageGb.toFixed(1)} GB): ${formatUsdCents(rag.cents.monthlyCents)} / mo`
    );
  }
  lines.push(
    `  Baseline Monthly Run Rate: ${formatUsdCents(totals.baselineMonthlyCents)} (Fixed ${formatUsdCents(totals.fixedMonthlyCents)} / Variable ${formatUsdCents(totals.variableMonthlyCents)})`,
    `  Reserve (${totals.reservePct}%): ${formatUsdCents(totals.reserveCents)}  |  50% Volume Spike Delta: +${formatUsdCents(totals.spike50PctDeltaCents)}`,
    `  Monthly Total Budget: ${formatUsdCents(totals.monthlyTotalCents)}  |  Annualized TCO: ${formatUsdCents(totals.annualTotalCents)}`
  );
  if (gpuBreakEven) {
    lines.push(
      `  GPU vs API Break-Even: ${gpuBreakEven.breakEvenMonthlyRequests === null ? 'Never (API cheaper per request)' : `${gpuBreakEven.breakEvenMonthlyRequests.toLocaleString('en-US')} req/mo`} (Self-hosted fixed ${formatUsdCents(gpuBreakEven.selfHostedFixedMonthlyCents)}/mo)`
    );
    if (gpuBreakEven.currentComparison) {
      lines.push(
        `  Current Volume Recommendation: ${gpuBreakEven.currentComparison.recommendedOption} (API ${formatUsdCents(gpuBreakEven.currentComparison.apiMonthlyCents)} vs GPU ${formatUsdCents(gpuBreakEven.currentComparison.selfHostedMonthlyCents)})`
      );
    }
  }
  return lines.join('\n');
}

export function formatCiRunnerMatrixText(report) {
  const { selected, monthlyMinutes } = report;
  const lines = [
    `GitHub Actions CI Runner Cost Matrix (${Math.round(monthlyMinutes).toLocaleString('en-US')} billable min/mo)`,
    `  Selected SKU: ${selected.label} ($${selected.usdPerMinute.toFixed(3)}/min | $${selected.usdPerHour.toFixed(2)}/hr)`,
    `  GitHub-Hosted Spend: ${formatUsdCents(selected.monthlyHostedCents)}/mo | ${formatUsdCents(selected.annualHostedCents)}/yr`,
  ];
  if (selected.selfHostedMonthlyCents !== null) {
    lines.push(
      `  Self-Hosted / Managed Baseline: ${formatUsdCents(selected.selfHostedMonthlyCents)}/mo (Break-Even: ${selected.breakEvenMinutes.toLocaleString('en-US')} min/mo)`,
      `  Recommendation: ${selected.recommendedOption} (Monthly Delta: ${formatUsdCents(selected.monthlySavingsCents)})`
    );
  }
  return lines.join('\n');
}

export function runCli(argv = process.argv.slice(2), io = {}) {
  const writeOut = io.stdout ?? ((s) => process.stdout.write(`${s}\n`));
  const writeErr = io.stderr ?? ((s) => process.stderr.write(`${s}\n`));

  let format = 'text';
  let presetName = null;
  let filePath = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      writeOut(HELP_TEXT.trimEnd());
      return 0;
    }
    if (arg === '--sample') {
      presetName = 'frontierRagAgent';
    } else if (arg === '--preset') {
      presetName = argv[i + 1] ?? '';
      i += 1;
    } else if (arg === '--json') {
      format = 'json';
    } else if (arg === '--format') {
      format = argv[i + 1] ?? '';
      i += 1;
    } else if (!arg.startsWith('-') && !filePath) {
      filePath = arg;
    } else {
      writeErr(`Unknown argument: ${arg}`);
      return 2;
    }
  }

  if (format !== 'text' && format !== 'json') {
    writeErr('Format must be "text" or "json".');
    return 2;
  }

  if (presetName === 'ci-runners' || presetName === 'ciRunners') {
    const report = calculateGithubActionsRunnerMatrix(CI_RUNNER_PRESET);
    if (format === 'json') {
      writeOut(JSON.stringify(report, null, 2));
    } else {
      writeOut(formatCiRunnerMatrixText(report));
    }
    return 0;
  }

  let stackInput;
  try {
    if (presetName) {
      if (!Object.hasOwn(FINOPS_PRESETS, presetName)) {
        const available = [...Object.keys(FINOPS_PRESETS), 'ci-runners'].join(', ');
        writeErr(`Unknown preset "${presetName}". Available: ${available}`);
        return 2;
      }
      stackInput = FINOPS_PRESETS[presetName];
    } else if (filePath) {
      stackInput = JSON.parse(readFileSync(filePath, 'utf8'));
    } else if (typeof io.stdinText === 'string') {
      stackInput = JSON.parse(io.stdinText);
    } else {
      stackInput = JSON.parse(readFileSync(0, 'utf8'));
    }
  } catch (err) {
    writeErr(`Failed to load FinOps JSON: ${err.message}`);
    return 2;
  }

  try {
    const report = calculateFinopsStackTco(stackInput);
    if (format === 'json') {
      writeOut(JSON.stringify(report, null, 2));
    } else {
      writeOut(formatFinopsText(report));
    }
    return 0;
  } catch (err) {
    writeErr(`FinOps calculation error: ${err.message}`);
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runCli();
}
