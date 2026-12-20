/**
 * Lift sync push (lift/SYNC.md). Public to Clerk; authenticated by the LIFT_SYNC_TOKEN bearer token.
 *
 * After the changes are stored, a planned session the phone moved to another day takes its plan workout along
 * (src/lib/lift/plan-follow.ts), and Google Calendar follows after the response. A session the push finished gets a
 * "Workout completed!" push after the response (src/lib/notifications). A template changed on the phone starts
 * plan-apply.yml after the response, so the lifts planned on it that have not started take the new sets and rest.
 */

import { after } from 'next/server';
import { sql } from '@/db';
import { pushWeek } from '@/lib/calendar-sync/push.mjs';
import { withActuals } from '@/lib/calendar-sync/actuals';
import { handlePush } from '@/lib/lift-sync/sync.mjs';
import type { ValidChange } from '@/lib/lift-sync/contract.mjs';
import { withTiming } from '@/lib/request-timing';
import { drizzleLiftRepository } from '@/lib/lift-sync/drizzle-repository';
import { followSessionsInPlan } from '@/lib/lift/plan-follow';
import { notifyLiftWorkouts } from '@/lib/notifications';
import { mondayOf } from '@/lib/plan/week.mjs';
import { dispatchWorkflow } from '@/lib/plan/proposals';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Moves the plan workouts of sessions the phone moved. Never fails the push: the Lift rows are already stored. */
async function followInPlan(applied: ValidChange[]) {
  try {
    const moves = await followSessionsInPlan(applied);
    if (moves.length === 0) return;
    after(async () => {
      for (const userId of new Set(moves.map((m) => m.userId))) {
        const weeks = new Set(moves.filter((m) => m.userId === userId).flatMap((m) => [mondayOf(m.from), mondayOf(m.to)]));
        for (const week of weeks) {
          try {
            await pushWeek(sql, userId, week, withActuals(userId));
          } catch (error) {
            console.error('Calendar push failed:', error);
          }
        }
      }
    });
  } catch (error) {
    console.error('Lift → plan follow failed:', error);
  }
}

/** Re-plans the lifts that have not started after a template change (the workflow queues, so a burst runs once more). */
async function replanAfterTemplateEdit(applied: ValidChange[]) {
  if (!applied.some((c) => c.entity === 'template' || c.entity === 'templateExercise')) return;
  const started = await dispatchWorkflow('plan-apply.yml').catch((e: unknown) => ({ error: String(e) }));
  if ('error' in started) console.error('Re-plan after a template edit failed:', started.error);
}

export async function POST(request: Request) {
  try {
    const applied: ValidChange[] = [];
    const rawBody = await request.text();
    const { result, serverTiming } = await withTiming('POST lift sync push', async () => {
      const pushed = await handlePush(
        { authorization: request.headers.get('authorization'), rawBody, token: process.env.LIFT_SYNC_TOKEN },
        drizzleLiftRepository,
        { applied }
      );
      if (pushed.status === 200 && applied.length) await followInPlan(applied);
      return pushed;
    });
    // A session finished on the phone: "Workout completed!" with a link to it (src/lib/notifications).
    if (result.status === 200 && applied.length) {
      after(() => notifyLiftWorkouts(applied));
      after(() => replanAfterTemplateEdit(applied));
    }
    return Response.json(result.body, { status: result.status, headers: { 'Server-Timing': serverTiming } });
  } catch (error) {
    console.error('Lift sync push failed:', error);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
