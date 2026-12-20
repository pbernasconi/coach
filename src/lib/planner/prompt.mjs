// The planner's prompt: week.md, with a part for the runs that need it (travel, a check-in, a change), bundled by
// scripts/planner-prompt.mjs. The user message is the week to plan. Pure.

import { placedDaysOf } from '../plan/day-blocks.mjs';
import { PROMPT_VERSION, WEEK_SOURCES } from './prompt-sources.generated.mjs';
import { weekText } from './week-plan.mjs';

export { PROMPT_VERSION };

/**
 * The system prompt for a run.
 * @param {{ travel?: boolean, checkin?: boolean, change?: boolean }} [parts]
 */
export function systemPrompt({ travel = false, checkin = false, change = false } = {}) {
  return [
    WEEK_SOURCES['week.md'],
    travel && WEEK_SOURCES['week-travel.md'],
    checkin && WEEK_SOURCES['week-checkin.md'],
    change && WEEK_SOURCES['week-change.md'],
  ].filter(Boolean).join('\n\n');
}

/** The answers Paolo gave: the request without its empty fields and Coach's own (kind, weekStart, revise). @param {any} request */
function answersOf(request) {
  const own = new Set(['kind', 'weekStart', 'revise']);
  return Object.fromEntries(Object.entries(request).filter(([k, v]) => !own.has(k) && v != null && v !== '' && !(typeof v === 'object' && !Object.keys(v).length)));
}

/**
 * The user message: the request, Paolo's note for a change, the current week for a check-in, and the profile.
 * @param {{ request: any, brief: string, today?: string | null, currentWeek?: string | null, done?: { day: string, session: string, detail: string }[],
 *   revise?: { note: string, plan: any } | null, now?: string | null }} p  now: the local time where he is, for a check-in
 */
export function userMessage({ request, brief, today = null, currentWeek = null, done = [], revise = null, now = null }) {
  const checkin = request.kind === 'checkin';
  const parts = [
    checkin
      ? `Check in on the week of ${request.weekStart} (a Monday). Today is ${today}.${now ? ` It is ${now} now.` : ''}`
      : `Plan the week of ${request.weekStart} (a Monday).`,
    `<request>\n${JSON.stringify(answersOf(request))}\n</request>`,
  ];
  if (revise) {
    parts.push(`<his_plan>\n${weekText(revise.plan, request.weekStart)}\n</his_plan>`, `<his_note>\n${revise.note}\n</his_note>`);
    const placed = placedDaysOf(revise.plan);
    if (placed.length) {
      parts.push(`He set the times on these days himself: ${placed.join(', ')}. Sessions can be hours apart there. Leave these days out of \`days\`, so they stay as they are, unless his note is about them.`);
    }
  }
  if (checkin) {
    parts.push(`<current_week>\n${currentWeek ?? 'No plan for this week yet.'}\n</current_week>`);
    parts.push(`<done>\n${done.map((d) => `${d.day} ${d.session} (${d.detail})`).join('\n') || 'Nothing yet.'}\n</done>`);
  }
  parts.push(`<profile>\n${brief}\n</profile>`);
  return parts.join('\n\n');
}
