// @ts-check
// One week planned, from the request and the profile to the plan Coach saves: the prompt, the conversation with Claude
// (loop.mjs) and the checks. run.ts runs it for Paolo and saves the result; scripts/evals runs it on test weeks. No
// database here.

import { checkPlan } from '../plan/proposal.mjs';
import { checkProposal, todayOf } from '../plan/rules.mjs';
import { stampZones } from '../plan/where.mjs';
import { doneThisWeek, plannerBrief, travels } from './brief.mjs';
import { planWithClaude } from './loop.mjs';
import { systemPrompt, userMessage } from './prompt.mjs';
import { expandRoutines } from './routines.mjs';

/** How hard the planner works. Low: the rules are checked in code and sent back when broken. */
export const EFFORT = 'low';

/** The profile's days with their zones (profile.mjs `where`). @param {any} context @returns {{ date: string, tz: string }[]} */
const whereOf = (context) => (Array.isArray(context?.where) ? context.where : []);

/** A plan as Claude wrote it, as Coach saves it: physio and stretches written out, each session on its day's clock. @param {any} plan @param {any} context */
export const finished = (plan, context) => stampZones(expandRoutines(plan).plan, whereOf(context));

/**
 * Checks a draft: the format first (a plan that fails it can't be saved), then Paolo's rules. `today` is the
 * check-in's day (R17: past days stay as they were).
 * @param {unknown} raw
 * @param {{ weekStart: string, request: any, context: any, today: string | null }} opts
 * @returns {import('./loop.mjs').CheckResult}
 */
export function checkDraft(raw, opts) {
  const expanded = expandRoutines(raw);
  const plan = stampZones(expanded.plan, whereOf(opts.context));
  const format = [...expanded.problems, ...checkPlan(plan, opts.weekStart).errors];
  if (format.length) return { ok: false, problems: format, saveable: false };
  const fails = checkProposal(plan, opts).issues.filter((i) => i.level === 'fail').map((i) => `${i.id}: ${i.message}`);
  return fails.length ? { ok: false, problems: fails, saveable: true } : { ok: true };
}

/** "Mon 23 Nov, 14:05 in Geneva (Europe/Zurich)": the time now where he is today, for a check-in. @param {any} context @param {string | null} today @param {number} now */
function nowWhere(context, today, now) {
  const d = whereOf(context).find((x) => x.date === today);
  const tz = d?.tz ?? context?.home?.tz ?? 'America/Los_Angeles';
  const at = new Date(now).toLocaleString('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const place = /** @type {any} */ (d)?.short ?? /** @type {any} */ (d)?.label ?? tz;
  return `${at} in ${place} (${tz})`;
}

/**
 * The plan a run starts from: the one Paolo wants changed, and for a check-in what he did this week, without the
 * sessions of days that have passed (R17). Null for a new week.
 * @param {any} plan @param {{ today: string | null, done: unknown[] } | null} checkin
 */
function baseOf(plan, checkin) {
  const base = plan && typeof plan === 'object' ? plan : null;
  if (!checkin) return base;
  const ahead = (/** @type {any} */ xs, /** @type {(x: any) => unknown} */ day) =>
    (Array.isArray(xs) ? xs : []).filter((x) => !checkin.today || String(day(x) ?? '').slice(0, 10) >= checkin.today);
  return { ...base, completed: checkin.done, events: ahead(base?.events, (e) => e.start), rest: ahead(base?.rest, (r) => r.day) };
}

/** The rules on what a full week holds: a change Paolo asks for can break them on purpose ("a ride instead of the long run"). */
const HIS_CALL = /^R(6|12): /;

/**
 * checkDraft for a change: his note wins over HIS_CALL rules. The first time one breaks, Claude hears it, because it may
 * have dropped the long run by accident; when it hands the same in again, the plan is saved and the review shows the rule.
 * @param {(plan: any) => import('./loop.mjs').CheckResult} check
 * @returns {(plan: any) => import('./loop.mjs').CheckResult}
 */
export function checkChange(check) {
  let asked = false;
  return (plan) => {
    const c = check(plan);
    if (c.ok || !c.problems.every((p) => HIS_CALL.test(p))) return c;
    if (asked) return { ok: true };
    asked = true;
    return { ...c, problems: c.problems.map((p) => `${p} If his note asks for this, send the same days again.`) };
  };
}

/**
 * @param {{
 *   client: any, request: any, md: string, context: any, revisePlan?: any, currentWeek?: string | null, now?: number,
 *   deadline?: number, stopAt?: number, model?: string, onDraft?: (plan: any, live: import('./loop.mjs').Live) => void,
 * }} p  md, context: the profile (profile.mjs) without `user`; revisePlan: the plan `request.revise.note` is about;
 *   currentWeek: a check-in's week as it is in Coach (current-week.mjs); now: epoch ms, the check-in's clock
 * @returns {Promise<import('./loop.mjs').PlanResult>} with `plan` as Coach saves it
 */
export async function planWeek({ client, request, md, context, revisePlan = null, currentWeek = null, now = Date.now(), deadline, stopAt, model, onDraft }) {
  const weekStart = request.weekStart;
  const checkin = request.kind === 'checkin';
  const today = checkin ? todayOf(context) : null;
  const done = checkin && today ? doneThisWeek(context, weekStart, today) : [];
  // "Ask for changes": Claude sends only the days that change; the rest stays as it was.
  const base = baseOf(revisePlan, checkin ? { today, done } : null);
  const check = (/** @type {any} */ plan) => checkDraft(plan, { weekStart, request, context, today });
  const result = await planWithClaude({
    client,
    system: systemPrompt({ travel: travels(context, request), checkin, change: Boolean(revisePlan) }),
    user: userMessage({
      request, brief: plannerBrief(md, context, weekStart, { today }), today, done,
      revise: revisePlan ? { note: request.revise.note, plan: base } : null, now: checkin ? nowWhere(context, today, now) : null, currentWeek,
    }),
    weekStart,
    base,
    check: revisePlan ? checkChange(check) : check,
    effort: EFFORT,
    deadline, stopAt, model,
    onDraft: onDraft && ((plan, live) => onDraft(finished(plan, context), live)),
  });
  return { ...result, plan: result.plan ? finished(result.plan, context) : null };
}
