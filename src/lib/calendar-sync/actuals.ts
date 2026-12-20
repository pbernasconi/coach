// The done workouts of a plan week, as the calendar push shows them (push.mjs doneEventFor): the matched Strava
// activity's name, real start and length, and its numbers; a Lift session by its name and sets. The match is the
// Plan page's (loadWeek), so the calendar and Coach always agree on what counts as done.

import { sql } from '@/db';
import { toDay } from '@/lib/db-time.mjs';
import { loadWeek } from '@/lib/plan/queries';
import { todayIn } from '@/lib/plan/week.mjs';
import { COACH_URL, HOME_TZ, type Actual } from './push.mjs';
import { actualFromActivity } from './actual.mjs';

type Row = Record<string, unknown>;

/** Workout id → what was done, for the week starting `weekStart`. */
export async function weekActuals(userId: string, weekStart: string): Promise<Map<string, Actual>> {
  const today = todayIn(HOME_TZ);
  // A week still to come has nothing done: no reads (Neon has a monthly quota).
  if (weekStart > today) return new Map();
  const week = await loadWeek(userId, weekStart, today);
  const done = week.workouts.filter((w) => w.state === 'done' && w.status !== 'skipped');
  const activityIds = done
    .map((w) => (w.match?.source === 'strava' ? w.match.id : (w.match?.activityId ?? null)))
    .filter((id): id is string => Boolean(id));
  const rows = activityIds.length
    ? ((await sql`
        SELECT strava_activity_id, name, sport_type, distance, moving_time, elapsed_time, start_date_local, timezone,
               average_heartrate, average_watts, weighted_average_watts, total_elevation_gain, tss
        FROM strava_activities WHERE user_id = ${userId} AND strava_activity_id = ANY(${activityIds})`) as Row[])
    : [];
  const byId = new Map(rows.map((r) => [String(r.strava_activity_id), r]));
  const lifts = new Map(week.lifts.map((l) => [l.id, l]));

  const out = new Map<string, Actual>();
  for (const w of done) {
    const m = w.match;
    const activity = m ? byId.get(m.source === 'strava' ? m.id : String(m.activityId ?? '')) : undefined;
    const fromActivity = activity
      ? actualFromActivity({ ...activity, start_date_local: localStamp(activity.start_date_local) }, COACH_URL)
      : null;
    if (m?.source === 'lift') {
      const lift = lifts.get(m.id);
      const sets = lift ? `${lift.setsLogged} sets` : null;
      out.set(w.id, {
        ...(fromActivity ?? {}),
        title: `🏋️ ${m.name || w.title}`,
        lines: [sets, ...(fromActivity?.lines ?? [])].filter((x): x is string => Boolean(x)),
        url: fromActivity?.url ?? null,
      });
    } else if (fromActivity) {
      out.set(w.id, fromActivity);
    } else {
      // Marked done by hand, or an activity not stored yet: the plan, ticked.
      out.set(w.id, { title: w.title });
    }
  }
  return out;
}

/** start_date_local is local wall-clock stored as UTC: 'YYYY-MM-DDTHH:MM'. */
function localStamp(v: unknown): string | null {
  if (v instanceof Date) return v.toISOString().slice(0, 16);
  const day = toDay(v);
  return typeof v === 'string' && v.length >= 16 ? v.replace(' ', 'T').slice(0, 16) : day ? `${day}T00:00` : null;
}

/** The push options that turn a done workout's event into the actual one. */
export const withActuals = (userId: string) => ({ actuals: (weekStart: string) => weekActuals(userId, weekStart) });
