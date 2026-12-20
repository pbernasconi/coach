/**
 * The planner: Coach plans a week (and a check-in on a week that has started) with the Claude API. It builds the
 * athlete profile (profile.mjs), asks Claude for the plan (loop.mjs), checks it against the format and Paolo's rules,
 * and saves it as a proposal for him to review. This is the only planner: there is no local or GitHub one.
 *
 * It needs ANTHROPIC_API_KEY in Vercel, and stops for the month at the cap (cost.mjs). A run that can't plan marks
 * the request failed with the reason, and the Plan page offers to try again.
 */

import Anthropic from '@anthropic-ai/sdk';
import { createId } from '@paralleldrive/cuid2';
import { sql } from '@/db';
import { toIso } from '@/lib/db-time.mjs';
import { claimRequest, failRequest, planOf, saveDraftSoFar, submitPlan, type PlanRequest } from '@/lib/plan/proposals';
import { monthSpend as spendOn, recordAiUsage } from '@/lib/ai-usage/store';
import { PLANNER_FEATURES } from '@/lib/ai-usage/usage.mjs';
import { PLANNER_MONTHLY_CAP_USD } from './cost.mjs';
import { currentWeekText } from './current-week.mjs';
import { isBadToolJson, MODEL, type Live } from './loop.mjs';
import { EFFORT, planWeek } from './plan-week.mjs';
import { buildProfile } from './profile.mjs';
import { PROMPT_VERSION } from './prompt.mjs';
import { summaryOf } from './routines.mjs';

/** The last Claude request starts before this; the function stops at 300 s (maxDuration). */
const BUDGET_MS = 170_000;
/** Every Claude request has ended by this, with time left to save the plan before the 300 s stop. */
const STOP_MS = 280_000;

type Row = Record<string, unknown>;

/** What this month's planner runs cost so far, in USD. */
export async function monthSpend(userId: string): Promise<number> {
  return spendOn(userId, PLANNER_FEATURES);
}

export type Readiness = { ready: boolean; reason: string; spent: number };

/** Whether the planner can run now, and why not when it can't. */
export async function plannerReady(userId: string): Promise<Readiness> {
  if (!process.env.ANTHROPIC_API_KEY) return { ready: false, reason: 'Coach has no Claude API key (ANTHROPIC_API_KEY in Vercel).', spent: 0 };
  const spent = await monthSpend(userId);
  if (spent >= PLANNER_MONTHLY_CAP_USD) {
    return { ready: false, reason: `This month's $${PLANNER_MONTHLY_CAP_USD} planner budget is used. It resets on the 1st.`, spent };
  }
  return { ready: true, reason: 'Ready', spent };
}

export type PlannerStatus = Readiness & { cap: number; lastRun: { at: string | null; status: string; costUsd: number } | null };

/** The Settings panel: whether the planner is ready, this month's spend, and the last run. */
export async function loadPlannerStatus(userId: string): Promise<PlannerStatus> {
  const readiness = await plannerReady(userId);
  const [last] = (await sql`
    SELECT created_at, status, cost_usd FROM plan_runs WHERE user_id = ${userId} AND kind = 'plan'
    ORDER BY created_at DESC LIMIT 1`) as Row[];
  return {
    ...readiness,
    cap: PLANNER_MONTHLY_CAP_USD,
    lastRun: last ? { at: toIso(last.created_at), status: String(last.status), costUsd: Number(last.cost_usd) } : null,
  };
}

const STOPS: Record<string, string> = {
  deadline: 'it ran out of time',
  refusal: 'Claude declined to plan it',
  max_tokens: 'the answer was too long',
  no_submit: 'Claude answered without a plan',
  repairs_used: 'the plan still broke a format rule after 3 tries',
  turns_used: 'it used all its turns',
  bad_json: 'Claude\'s plan came back garbled three times',
};

/**
 * The words Paolo sees when a run fails: one short sentence. An SDK error can carry the whole plan it could not
 * read (the broken JSON), which must never reach the screen.
 */
export function failureWords(error: unknown): string {
  if (error instanceof Anthropic.APIError) return `Claude API error ${error.status ?? ''}`.trim();
  if (isBadToolJson(error)) return 'Claude\'s plan came back garbled';
  const m = error instanceof Error ? error.message : 'unknown error';
  return m.split(/[.\n]/)[0].slice(0, 120) || 'unknown error';
}

/** Plans the request `proposalId`. Never throws: a run that can't plan marks the request failed, with the reason. */
export async function runPlanner(userId: string, proposalId: string): Promise<{ ok: boolean; stop: string }> {
  const started = Date.now();
  const readiness = await plannerReady(userId);
  if (!readiness.ready) {
    await failRequest(userId, proposalId, readiness.reason);
    return { ok: false, stop: 'not_ready' };
  }
  const claimed = await claimRequest(userId, proposalId);
  if (!claimed) return { ok: false, stop: 'not_open' };
  const request = claimed.request;
  const runId = createId();
  await sql`
    INSERT INTO plan_runs (id, user_id, proposal_id, kind, model, prompt_version, status)
    VALUES (${runId}, ${userId}, ${proposalId}, 'plan', ${MODEL}, ${PROMPT_VERSION}, 'running')`;
  try {
    const profile = await buildProfile(sql, { userId, weekOf: request.weekStart });
    const context: Record<string, unknown> = { ...profile.json };
    delete context.user;
    // The plan Paolo commented on ("Ask for changes").
    const revisePlan = request.revise ? await planOf(userId, request.revise.fromId) : null;
    // The week so far goes on the planning screen while Claude writes the rest (one write at a time).
    let writing: Promise<unknown> = Promise.resolve();
    let busy = false;
    const onDraft = (partial: Record<string, unknown>, live: Live) => {
      if (busy) return;
      busy = true;
      writing = saveDraftSoFar(userId, proposalId, { ...partial, live })
        .catch((e) => console.error('Planner draft so far:', e instanceof Error ? e.message : e))
        .finally(() => { busy = false; });
    };
    const result = await planWeek({
      // One retry at most, and every request ends by stopAt: the function stops at 300 s (maxDuration), and a run
      // cut off there would leave the screen drafting until the 6-minute sweep.
      client: new Anthropic({ timeout: 280_000, maxRetries: 1 }),
      request,
      md: profile.md,
      context,
      revisePlan,
      currentWeek: request.kind === 'checkin' ? await currentWeekText(sql, userId, request.weekStart) : null,
      deadline: started + BUDGET_MS,
      stopAt: started + STOP_MS,
      onDraft,
    });
    await writing;
    const plan = result.plan;
    const saved = plan ? await submitPlan(userId, proposalId, plan, summaryOf(plan), context) : null;
    const ok = Boolean(saved && !('error' in saved));
    await sql`
      UPDATE plan_runs SET status = ${ok ? 'ok' : 'failed'}, stop = ${result.stop}, turns = ${result.turns}, submits = ${result.submits},
        first_draft_problems = ${JSON.stringify(result.firstDraftProblems ?? [])}::jsonb,
        input_tokens = ${result.usage.input}, output_tokens = ${result.usage.output},
        cache_read_tokens = ${result.usage.cacheRead}, cache_write_tokens = ${result.usage.cacheWrite},
        cost_usd = ${result.usage.usd}, duration_ms = ${Date.now() - started},
        error = ${saved && 'error' in saved ? String(saved.error).slice(0, 500) : null}
      WHERE id = ${runId}`;
    await recordAiUsage(userId, {
      feature: 'planner', model: result.model ?? MODEL, effort: EFFORT, usage: result.usage, durationMs: Date.now() - started, ok, refId: runId,
    });
    // submitPlan already marked a plan that failed the format; this covers a run that produced no plan.
    if (!saved) await failRequest(userId, proposalId, `The planner stopped: ${STOPS[result.stop] ?? result.stop}. Try again.`);
    return { ok, stop: result.stop };
  } catch (error) {
    const message = failureWords(error);
    const detail = error instanceof Error ? error.message : String(error);
    console.error('Planner failed:', detail.slice(0, 2000));
    await sql`
      UPDATE plan_runs SET status = 'failed', error = ${detail.slice(0, 500)}, duration_ms = ${Date.now() - started}
      WHERE id = ${runId}`;
    await recordAiUsage(userId, { feature: 'planner', model: MODEL, effort: EFFORT, durationMs: Date.now() - started, ok: false, refId: runId });
    await failRequest(userId, proposalId, `The planner failed (${message}). Try again.`);
    return { ok: false, stop: 'error' };
  }
}
