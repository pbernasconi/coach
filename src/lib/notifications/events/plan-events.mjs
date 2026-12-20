// The planning domain of NOTIFICATION_EVENTS: the weekend nudge to plan next week, sent Saturday and again Sunday
// while next week has no accepted plan (src/app/api/cron/plan-reminder, planner-steps.mjs planReminder).

import { z } from 'zod';
import { HOUR_SECONDS, defineEvent } from './define.mjs';

export const planReminderPayload = z.object({
  /** Monday of the week to plan. */
  weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** Which nudge: Saturday's or Sunday's. */
  slot: z.enum(['sat', 'sun']),
  /** "Dec 7–13". */
  datesText: z.string().min(1).max(40),
  /** Coach's draft of the week is waiting for review. */
  draftReady: z.boolean(),
});

export const PLAN_NOTIFICATION_EVENTS = {
  'plan.reminder': defineEvent({
    category: 'planning',
    payload: planReminderPayload,
    idempotencyKey: (p) => `plan.reminder:${p.weekStart}:${p.slot}`,
    title: (p) => `Plan ${p.datesText}`,
    body: (p) =>
      p.draftReady
        ? 'Coach drafted next week. Review it and accept to put it on your calendar.'
        : p.slot === 'sat'
          ? "Next week isn't planned yet. Take five minutes to plan it."
          : "Next week still isn't planned. Finish planning before Monday.",
    destination: (p) => ({ kind: 'planner', week: p.weekStart }),
    // Sunday's replaces Saturday's on the lock screen.
    collapseKey: (p) => `plan:${p.weekStart}`,
    threadKey: () => 'plan',
    interruptionLevel: 'active',
    ttlSeconds: 12 * HOUR_SECONDS,
  }),
};
