// The numbers of an eval run: passes per case, the gate, the comparison with an earlier run, and the prompt fingerprint
// that a passed run signs. Pure. The shapes follow the eval set of ops-studio (tools/evals).

import { createHash } from 'node:crypto';
import { MODEL, THINKING } from '../../src/lib/planner/loop.mjs';
import { EFFORT } from '../../src/lib/planner/plan-week.mjs';
import { PROMPT_VERSION } from '../../src/lib/planner/prompt.mjs';
import { SUBMIT_WEEK } from '../../src/lib/planner/week-plan.mjs';

/** What a run must reach. Time and cost are limits on the middle and the mean, because one slow answer is noise. */
export const GATE = { trials: 3, passRate: 0.9, casePassRate: 0.6, medianSeconds: 20, meanUsd: 0.08 };

/**
 * @typedef {{ caseId: string, trial: number, grades: { id: string, passed: boolean, reason: string }[], seconds: number, usd: number,
 *   judgeUsd: number, submits: number, error?: string, message?: boolean, plan?: string, text?: string, review?: any }} Trial
 * @typedef {{ id: string, title: string, trials: number, passed: number, rate: number, seconds: number, usd: number, reasons: string[] }} CaseResult
 */

export const passedAll = (/** @type {Trial} */ t) => !t.error && t.grades.length > 0 && t.grades.every((g) => g.passed);
const mean = (/** @type {number[]} */ xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
/** The middle value (the lower one of two). @param {number[]} xs */
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.ceil(xs.length / 2) - 1] ?? 0;

/** The likely range of the real pass rate (Wilson, 95%). @param {number} passed @param {number} total */
export function passRange(passed, total) {
  if (!total) return { low: 0, high: 1 };
  const z2 = 1.96 ** 2;
  const p = passed / total;
  const half = (1.96 * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total)) / (1 + z2 / total);
  const center = (p + z2 / (2 * total)) / (1 + z2 / total);
  return { low: Math.max(0, center - half), high: Math.min(1, center + half) };
}

/** @param {{ id: string, title: string }[]} cases @param {Trial[]} trials */
export function summary(cases, trials) {
  /** @type {CaseResult[]} */
  const byCase = cases.map((c) => {
    const ts = trials.filter((t) => t.caseId === c.id);
    const passed = ts.filter(passedAll).length;
    return {
      id: c.id, title: c.title, trials: ts.length, passed, rate: ts.length ? passed / ts.length : 0, seconds: mean(ts.map((t) => t.seconds)), usd: mean(ts.map((t) => t.usd)),
      reasons: [...new Set(ts.flatMap((t) => (t.error ? [`error: ${t.error}`] : t.grades.filter((g) => !g.passed).map((g) => (g.reason === g.id ? `not true: ${g.id}` : `${g.id}: ${g.reason}`)))))],
    };
  });
  const planned = trials.filter((t) => !t.error);
  return {
    cases: byCase, trials: trials.length, passed: trials.filter(passedAll).length, rate: trials.length ? trials.filter(passedAll).length / trials.length : 0,
    medianSeconds: median(planned.map((t) => t.seconds)), meanUsd: mean(planned.map((t) => t.usd)), totalUsd: trials.reduce((s, t) => s + t.usd + t.judgeUsd, 0),
  };
}

/** Why a run does not pass the gate; empty when it does. @param {ReturnType<typeof summary>} s */
export function gateProblems(s) {
  const pct = (/** @type {number} */ x) => `${Math.round(x * 100)}%`;
  return [
    ...(s.cases.some((c) => c.trials < GATE.trials) ? [`every case needs ${GATE.trials} trials`] : []),
    ...(s.rate < GATE.passRate ? [`${pct(s.rate)} of the trials passed; the gate is ${pct(GATE.passRate)}`] : []),
    ...s.cases.filter((c) => c.trials && c.rate < GATE.casePassRate).map((c) => `${c.id} passed ${c.passed} of ${c.trials}`),
    ...(s.medianSeconds > GATE.medianSeconds ? [`a draft took ${s.medianSeconds.toFixed(1)} s (median); the limit is ${GATE.medianSeconds} s`] : []),
    ...(s.meanUsd > GATE.meanUsd ? [`a draft cost $${s.meanUsd.toFixed(3)} on average; the limit is $${GATE.meanUsd}`] : []),
  ];
}

/** The cases that got better or worse than in an earlier run. @param {ReturnType<typeof summary>} old @param {ReturnType<typeof summary>} now */
export function compare(old, now) {
  const was = new Map(old.cases.map((c) => [c.id, c]));
  const both = now.cases.filter((c) => was.has(c.id));
  const line = (/** @type {CaseResult} */ c) => `${c.id} ${was.get(c.id)?.passed}/${was.get(c.id)?.trials} → ${c.passed}/${c.trials}`;
  return {
    better: both.filter((c) => c.rate > (was.get(c.id)?.rate ?? 0)).map(line), worse: both.filter((c) => c.rate < (was.get(c.id)?.rate ?? 0)).map(line),
    seconds: now.medianSeconds - old.medianSeconds, usd: now.meanUsd - old.meanUsd,
  };
}

/** What a passed run vouches for: the prompt files, the tool, the model, the effort and the thinking. @param {Record<string, unknown>} [parts] */
export function fingerprint(parts = { prompt: PROMPT_VERSION, tool: SUBMIT_WEEK, model: MODEL, effort: EFFORT, thinking: THINKING }) {
  return `sha256:${createHash('sha256').update(JSON.stringify(parts)).digest('hex')}`;
}
