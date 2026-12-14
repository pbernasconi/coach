#!/usr/bin/env node
/**
 * Runs the real planner on test weeks and grades each plan (npm run eval:planner). It calls the Claude API: a full run
 * (every case, 3 trials) costs about $2, so run it by hand, after a change to the planner's prompt, tool or model.
 *
 *   ANTHROPIC_API_KEY=… npm run eval:planner                    every case, 3 trials; a pass signs the prompt
 *   … npm run eval:planner -- --only change --trials 1          some cases, a quick look (signs nothing)
 *   … npm run eval:planner -- --model claude-opus-5-5           another model, to compare (signs nothing)
 *   … npm run eval:planner -- --against <report.json>           what got better or worse
 *   npm run eval:planner -- --list                              the cases, no API calls
 *
 * --max-usd (default 3) starts no more trials once that is spent. The reports, with every plan and text, go to
 * ~/work/personal/_data/coach/evals (EVAL_OUT). Nothing is saved in Coach. Exit code 1 when the gate fails.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import Anthropic from '@anthropic-ai/sdk';
import { MODEL } from '../../src/lib/planner/loop.mjs';
import { planWeek } from '../../src/lib/planner/plan-week.mjs';
import { weekText } from '../../src/lib/planner/week-plan.mjs';
import { codeGrades, judgeGrades } from './graders.mjs';
import { plannerCases } from './planner-cases.mjs';
import { compare, fingerprint, GATE, gateProblems, passedAll, passRange, summary } from './report.mjs';

const SIGNED = fileURLToPath(new URL('planner-signed.json', import.meta.url));
const AT_ONCE = 4;

/** @param {any} client @param {import('./planner-cases.mjs').PlannerCase} c @param {number} trial @param {string} model @returns {Promise<import('./report.mjs').Trial>} */
async function runTrial(client, c, trial, model) {
  const started = Date.now();
  let text = '';
  try {
    const result = await planWeek({
      client, request: c.request, md: c.md, context: c.context, revisePlan: c.revisePlan, currentWeek: c.currentWeek, now: c.now, model,
      onDraft: (_plan, live) => { if (live.text) text = live.text; },
    });
    const seconds = (Date.now() - started) / 1000;
    const grades = codeGrades(c, result);
    const judged = result.plan ? await judgeGrades(client, c, result.plan, text) : null;
    return {
      caseId: c.id, trial, grades: [...grades, ...(judged?.grades ?? [])], seconds, usd: result.usage.usd, judgeUsd: judged?.usage.usd ?? 0, submits: result.submits,
      message: judged?.message, text, plan: result.plan ? weekText(result.plan, c.request.weekStart) : undefined, review: result.plan?.review,
    };
  } catch (e) {
    return { caseId: c.id, trial, grades: [], seconds: (Date.now() - started) / 1000, usd: 0, judgeUsd: 0, submits: 0, error: e instanceof Error ? e.message.slice(0, 300) : String(e) };
  }
}

async function main() {
  const { values: o } = parseArgs({
    options: {
      only: { type: 'string' }, trials: { type: 'string', default: String(GATE.trials) }, model: { type: 'string', default: MODEL },
      against: { type: 'string' }, 'max-usd': { type: 'string', default: '3' }, list: { type: 'boolean' },
    },
  });
  const all = plannerCases();
  const cases = o.only ? all.filter((c) => new RegExp(o.only, 'i').test(c.id)) : all;
  if (o.list) return cases.forEach((c) => console.log(`${c.id.padEnd(22)} ${c.title}`));
  const trials = Number(o.trials);
  const maxUsd = Number(o['max-usd']);
  if (!cases.length || !(trials >= 1) || !(maxUsd > 0)) throw new Error('Nothing to run: check --only, --trials and --max-usd.');
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('Set ANTHROPIC_API_KEY (1Password) for this command only.');
  const old = o.against ? JSON.parse(readFileSync(o.against, 'utf8')) : null;
  // Taken now, so an edit to a prompt during the run is not signed.
  const tested = fingerprint();

  const client = new Anthropic({ timeout: 280_000, maxRetries: 1 });
  const jobs = Array.from({ length: trials }, (_, t) => cases.map((c) => ({ c, trial: t + 1 }))).flat();
  /** @type {import('./report.mjs').Trial[]} */
  const done = [];
  let spent = 0;
  let next = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (next < jobs.length && spent < maxUsd) {
      const { c, trial } = jobs[next++];
      const t = await runTrial(client, c, trial, o.model);
      spent += t.usd + t.judgeUsd;
      done.push(t);
      console.log(`${passedAll(t) ? '✓' : '✗'} ${c.id} #${trial}  ${t.seconds.toFixed(1)} s  $${t.usd.toFixed(3)}${t.submits > 1 ? `  ${t.submits} tries` : ''}`);
    }
  }));

  const s = summary(cases, done);
  const range = passRange(s.passed, s.trials);
  console.log(`\n${'case'.padEnd(22)} pass   time    cost`);
  for (const c of s.cases) {
    console.log(`${c.id.padEnd(22)} ${c.passed}/${c.trials}  ${c.seconds.toFixed(1).padStart(5)} s  $${c.usd.toFixed(3)}`);
    for (const r of c.reasons) console.log(`    ${r}`);
  }
  console.log(`\n${s.passed} of ${s.trials} passed (the real rate is likely ${Math.round(range.low * 100)}–${Math.round(range.high * 100)}%). Draft: ${s.medianSeconds.toFixed(1)} s median, $${s.meanUsd.toFixed(3)} mean. This run: $${s.totalUsd.toFixed(2)}.`);
  console.log(`The live message agrees with the week in ${done.filter((t) => t.message).length} of ${done.length} (reported only).`);
  if (done.length < jobs.length) console.log(`Stopped at --max-usd ${maxUsd}: ${jobs.length - done.length} trials did not run.`);
  if (old) {
    const d = compare(old.summary, s);
    console.log(`Against ${o.against}: better ${d.better.join(', ') || 'none'}; worse ${d.worse.join(', ') || 'none'}; ${d.seconds >= 0 ? '+' : ''}${d.seconds.toFixed(1)} s, ${d.usd >= 0 ? '+' : '−'}$${Math.abs(d.usd).toFixed(3)} a draft.`);
  }

  const out = process.env.EVAL_OUT ?? `${homedir()}/work/personal/_data/coach/evals`;
  mkdirSync(out, { recursive: true });
  const at = new Date().toISOString();
  const file = `${out}/planner-${at.slice(0, 19).replace(/[-:]/g, '')}.json`;
  writeFileSync(file, JSON.stringify({ at, model: o.model, fingerprint: tested, summary: s, trials: done }, null, 1));
  console.log(`Report: ${file}`);

  const problems = gateProblems(s);
  if (problems.length) {
    console.log(`Gate: not passed. ${problems.join('; ')}.`);
    process.exitCode = 1;
  } else if (cases.length < all.length || o.model !== MODEL || tested !== fingerprint()) {
    console.log('Gate: passed, but not signed (a run of every case on the planner\'s own model signs it).');
  } else {
    writeFileSync(SIGNED, `${JSON.stringify({ fingerprint: tested, model: MODEL, passed: s.passed, trials: s.trials, medianSeconds: Number(s.medianSeconds.toFixed(1)), meanUsd: Number(s.meanUsd.toFixed(3)), at }, null, 2)}\n`);
    console.log('Gate: passed and signed. Commit scripts/evals/planner-signed.json.');
  }
}

await main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
