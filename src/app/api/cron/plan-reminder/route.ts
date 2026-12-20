/**
 * The weekend nudge to plan next week (lift/PUSH.md, `plan.reminder`): Saturday from 10:00 and Sunday from 17:00 on
 * the clock of wherever Paolo is (his calendar's flights and holds, where.mjs), while next week has no accepted plan.
 * Called every hour by .github/workflows/sync.yml; the notice's idempotency key sends each nudge once. The answer has
 * the decision only. Bearer CRON_SECRET; public to Clerk (/api/cron).
 */

import { HOME_TZ } from '@/lib/calendar-sync/push.mjs';
import { isAuthorized } from '@/lib/lift-sync/auth.mjs';
import { notifier } from '@/lib/notifications';
import { homeWeek, loadWeekView } from '@/lib/plan/planning-context';
import { planReminder, weekDates } from '@/lib/plan/planner-steps.mjs';
import { acceptedWeeks, weekProposal } from '@/lib/plan/proposals';
import { ownerId } from '@/lib/plan/queries';
import { mondayOf, todayIn } from '@/lib/plan/week.mjs';
import { zoneOf } from '@/lib/plan/where.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const headers = { 'Cache-Control': 'no-store' };

/** The date and hour now in `tz`. */
function localNow(tz: string, now = new Date()) {
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(now));
  return { date: todayIn(tz, now), hour };
}

export async function GET(request: Request) {
  if (!isAuthorized(request.headers.get('authorization'), process.env.CRON_SECRET)) {
    return Response.json({ error: 'unauthorized' }, { status: 401, headers });
  }
  try {
    const userId = await ownerId();
    if (!userId) return Response.json({ skipped: 'no user' }, { headers });
    const home = todayIn(HOME_TZ);
    // Only the weekend can nudge (Friday evening at home is already Saturday further east).
    const day = new Date(`${home}T12:00:00Z`).getUTCDay();
    if (![5, 6, 0].includes(day)) return Response.json({ skipped: 'weekday' }, { headers });
    const monday = mondayOf(home);
    const where = await loadWeekView(userId, monday).then((v) => v.where).catch(() => homeWeek(monday));
    const tz = zoneOf(where.days, home, HOME_TZ);
    const now = localNow(tz);
    const accepted = await acceptedWeeks(userId, mondayOf(now.date));
    const due = planReminder({ ...now, accepted });
    if (!due) return Response.json({ skipped: 'not due', tz }, { headers });
    const draft = await weekProposal(userId, due.weekStart);
    const r = await notifier.notify('plan.reminder', {
      weekStart: due.weekStart, slot: due.slot, datesText: weekDates(due.weekStart), draftReady: draft?.status === 'proposed',
    }, { userId });
    return Response.json({ week: due.weekStart, slot: due.slot, tz, status: r.status }, { headers });
  } catch (error) {
    console.error('Plan reminder failed:', error instanceof Error ? error.message : 'unknown error');
    return Response.json({ error: 'internal error' }, { status: 500, headers });
  }
}
