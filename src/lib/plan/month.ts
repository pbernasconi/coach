import { sql } from '@/db';
import { toDay, toIso } from '@/lib/db-time.mjs';
import { loadLiftModel } from '@/lib/lift-dashboard/queries';
import { sessionSummaries } from '@/lib/lift-dashboard/stats.mjs';
import { richSession, type RichSession } from '@/lib/lift/session';
import { followWorkoutInLift, removeFromLift } from '@/lib/lift/edit-store';
import type { Workout } from './queries';
import { complianceOf } from './compliance.mjs';
import { endTimeOf } from './end-time.mjs';
import { libraryFrom, monthWeeks, weekSummary } from './calendar.mjs';
import { addDays, matchActivityId, matchWeek, mondayOf, sportOf, sportOfStrava } from './week.mjs';
import { planSource } from './change-source.mjs';
import { swapRunToZwiftFields } from './swap-zwift.mjs';

export type Compliance = { level: string; label: string; ratio: number | null; basis: 'duration' | 'tss' | 'sets' | null };

export type CalendarActivity = {
  id: string;
  date: string;
  sport: string;
  name: string;
  km: number;
  min: number;
  tss: number | null;
  commute: boolean;
  url: string;
};

export type CalendarLift = { id: string; date: string; name: string; setsLogged: number };

/** imported: the row came from plans/<week>.json (a re-import adds it again after a remove). */
/** A Lift session in full: each exercise with its picture, its sets, their targets and what was logged. */
export type LiftSessionDetail = RichSession;

export type CalendarWorkout = Workout & {
  compliance: Compliance;
  actual: { min: number | null; tss: number | null; km?: number | null } | null;
  imported: boolean;
  /** Strength: the Lift session planned for it (lift_session_id), else the Lift session that matched it. */
  lift: LiftSessionDetail | null;
  /** The Lift session planned for it (training_plan_activities.lift_session_id), as stored. */
  liftSessionId: string | null;
  /** Where its steps are, per device ('garmin' for runs, 'zwift' for indoor rides; src/lib/workouts/sync.mjs). */
  syncs: Record<string, { status: string; error: string | null; syncedAt: string | null }>;
};

export type LoadRow = { date: string; ctl: number; atl: number; tsb: number };

export type WeekSummary = {
  monday: string;
  done: { min: number; km: number; tss: number; count: number; liftSessions: number; bySport: Record<string, number> };
  planned: { min: number; tss: number; count: number; done: number; missed: number; skipped: number };
  fitness: LoadRow | null;
};

export type CalendarRange = {
  today: string;
  weeks: string[]; // Mondays
  workouts: CalendarWorkout[];
  activities: CalendarActivity[];
  lifts: CalendarLift[];
  summaries: WeekSummary[];
};

export type LibraryItem = {
  id: string; // 'plan:<training_plan_activities.id>' or 'lift:<template id>'
  source: 'plan' | 'lift';
  sport: string;
  title: string;
  duration: number | null;
  tss: number | null;
  intensity: string | null;
  description: string | null;
  lastUsed: string | null;
  uses: number;
};

type Row = Record<string, unknown>;
const dayOf = (v: unknown) => toDay(v) ?? '';
const num = (v: unknown) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

function toWorkout(r: Row): Omit<Workout, 'state' | 'match'> {
  return {
    id: String(r.id),
    date: dayOf(r.scheduled_date),
    startTime: (r.start_time as string) ?? null,
    endTime: endTimeOf(r as never),
    timeZone: (r.time_zone as string) ?? null,
    title: String(r.title),
    sport: String(r.activity_type ?? 'other'),
    workoutType: (r.workout_type as string) ?? null,
    intensity: (r.intensity as string) ?? null,
    duration: num(r.duration),
    distance: num(r.distance),
    tss: num(r.tss),
    why: (r.why as string) ?? null,
    description: (r.description as string) ?? null,
    status: r.status === 'skipped' ? 'skipped' : r.status === 'done' ? 'done' : 'planned',
    skipReason: r.status === 'skipped' ? ((r.skip_reason as string) ?? null) : null,
    adaptedFrom: (r.adapted_from as Record<string, unknown>) ?? null,
    sortOrder: Number(r.sort_order ?? 0),
    steps: (r.steps as Workout['steps']) ?? null,
  };
}

/**
 * Everything the calendar shows for the weeks from `fromMonday` to `toMonday` (inclusive): planned workouts with
 * their match and compliance, Strava activities, Lift sessions, and one summary per week.
 */
export async function loadRange(userId: string, fromMonday: string, toMonday: string, today: string): Promise<CalendarRange> {
  const from = mondayOf(fromMonday);
  const to = addDays(mondayOf(toMonday), 6);
  const end = addDays(to, 1);
  const [planRows, actRows, loadRows, lift] = await Promise.all([
    sql`
      SELECT a.id, a.scheduled_date, a.start_time, a.end_time, a.time_zone, a.title, a.activity_type, a.workout_type, a.intensity,
             a.duration, a.distance, a.tss, a.why, a.description, a.status, a.skip_reason, a.adapted_from, a.sort_order, a.source_key, a.matched_activity_id,
             -- A link to a Lift session that was deleted (discarded on the phone, or removed with a skipped workout)
             -- reads as none: the workout opens as not started instead of a session that is gone (the App API's
             -- /lift/sessions/{id} answers 404 for it). The stored link stays, so an un-skip brings the session back.
             CASE WHEN EXISTS (
               SELECT 1 FROM lift_rows l
               WHERE l.entity = 'session' AND l.id::text = lower(a.lift_session_id) AND l.deleted_at IS NOT NULL
             ) THEN NULL ELSE a.lift_session_id END AS lift_session_id,
             a.steps,
             (SELECT json_object_agg(s.target, json_build_object('status', s.status, 'error', s.last_error, 'syncedAt', s.synced_at))
                FROM workout_syncs s WHERE s.activity_id = a.id) AS syncs
      FROM training_plan_activities a JOIN training_plans p ON p.id = a.plan_id
      WHERE p.user_id = ${userId} AND a.scheduled_date >= ${from} AND a.scheduled_date < ${end}
      ORDER BY a.scheduled_date, a.sort_order, a.start_time NULLS LAST` as Promise<Row[]>,
    sql`
      SELECT strava_activity_id, start_date_local, sport_type, name, distance, moving_time, tss, commute
      FROM strava_activities
      WHERE user_id = ${userId} AND start_date_local >= ${from} AND start_date_local < ${end}
      ORDER BY start_date_local` as Promise<Row[]>,
    sql`
      SELECT date, ctl, atl, tsb FROM daily_training_load
      WHERE user_id = ${userId} AND date >= ${from} AND date < ${end} ORDER BY date` as Promise<Row[]>,
    loadLiftModel().catch((e) => {
      console.error('Lift model failed:', e);
      return null;
    }),
  ]);

  const activities: CalendarActivity[] = actRows.map((r) => ({
    id: String(r.strava_activity_id),
    date: dayOf(r.start_date_local),
    sport: sportOfStrava(r.sport_type),
    name: String(r.name ?? ''),
    km: Math.round(Number(r.distance ?? 0) / 100) / 10,
    min: Math.round(Number(r.moving_time ?? 0) / 60),
    tss: num(r.tss),
    commute: Boolean(r.commute),
    url: `/activities/${r.strava_activity_id}`,
  }));

  const lifts: CalendarLift[] = lift
    ? (sessionSummaries(lift.model, lift.unit) as { id: string; day: string; title: string; setsLogged: number }[])
        .filter((s) => s.day >= from && s.day <= to)
        .map((s) => ({ id: s.id, date: s.day, name: s.title || 'Lift session', setsLogged: s.setsLogged }))
    : [];

  const base = planRows.map(toWorkout);
  const imported = new Set(planRows.filter((r) => r.source_key).map((r) => String(r.id)));
  const linkedIds = new Map(planRows.map((r) => [String(r.id), r.lift_session_id ? String(r.lift_session_id) : null]));
  const pins = new Map(planRows.map((r) => [String(r.id), r.matched_activity_id ? String(r.matched_activity_id) : null]));
  const matched = matchWeek(base.map((w) => ({ ...w, liftSessionId: linkedIds.get(w.id), pinnedActivityId: pins.get(w.id) })), activities, lifts, today) as Map<string, { status: Workout['state']; match: Workout['match'] }>;
  const byStrava = new Map(activities.map((a) => [a.id, a]));
  const linked = new Map(planRows.map((r) => [String(r.id), r.lift_session_id ? String(r.lift_session_id) : null]));
  const syncOf = new Map(
    planRows.map((r) => {
      const all = (r.syncs ?? {}) as Record<string, { status: string; error: string | null; syncedAt: unknown }>;
      const out: CalendarWorkout['syncs'] = {};
      for (const [k, s] of Object.entries(all)) out[k] = { status: s.status, error: s.error, syncedAt: toIso(s.syncedAt) };
      // Zwift rides go through intervals.icu in the cloud; its state is the Zwift state (the Mac folder is the fallback).
      if (out.intervals) out.zwift = out.intervals;
      return [String(r.id), out] as const;
    })
  );
  const liftOf = (id: string | null) => (lift && id ? richSession(lift.model, id, lift.unit) : null);
  const workouts: CalendarWorkout[] = base.map((w) => {
    const m = matched.get(w.id)!;
    const liftDetail = liftOf(linked.get(w.id) ?? (m.match?.source === 'lift' ? m.match.id : null));
    const actId = matchActivityId(m.match);
    const act = actId ? byStrava.get(actId) : null;
    const actual = m.match ? { min: act?.min ?? null, tss: act?.tss ?? null, km: act?.km || null } : null;
    // A Lift session is measured by its working sets: 2 of 6 logged is partly done, whatever the watch timed.
    const working = liftDetail?.exercises.flatMap((e) => e.sets.filter((s) => s.kind !== 'warmUp')) ?? [];
    const sets = working.length ? { done: working.filter((s) => s.status === 'done').length, planned: working.length } : null;
    const compliance = complianceOf(w, m.status, actual, { rest: sportOf(w) === 'rest', sets }) as Compliance;
    return { ...w, state: m.status, match: m.match, actual, compliance, imported: imported.has(w.id), lift: liftDetail, liftSessionId: linked.get(w.id) ?? null, syncs: syncOf.get(w.id) ?? {} };
  });

  const load: LoadRow[] = loadRows.map((r) => ({ date: dayOf(r.date), ctl: Number(r.ctl), atl: Number(r.atl), tsb: Number(r.tsb) }));
  const weeks: string[] = [];
  for (let w = from; w <= to; w = addDays(w, 7)) weeks.push(w);
  const summaries = weeks.map((w) => weekSummary(w, { activities, lifts, workouts, load, today }) as WeekSummary);
  return { today, weeks, workouts, activities, lifts, summaries };
}

/** The month calendar for 'YYYY-MM'. */
export function loadMonth(userId: string, month: string, today: string) {
  const weeks = monthWeeks(month);
  return loadRange(userId, weeks[0], weeks.at(-1)!, today);
}

/** Lift templates with their slots as text ("3 × 5 @ 225 lb Back squat"). */
async function liftTemplates(): Promise<{ id: string; name: string; position: number; slots: string[] }[]> {
  const rows = (await sql`
    SELECT entity, id, payload FROM lift_rows
    WHERE deleted_at IS NULL AND entity IN ('template', 'templateExercise', 'exercise')`) as { entity: string; id: string; payload: Record<string, unknown> }[];
  const names = new Map(rows.filter((r) => r.entity === 'exercise').map((r) => [String(r.id).toLowerCase(), String(r.payload.name ?? '')]));
  return rows
    .filter((r) => r.entity === 'template' && !r.payload.deletedAt)
    .map((t) => {
      const id = String(t.id).toLowerCase();
      const slots = rows
        .filter((r) => r.entity === 'templateExercise' && !r.payload.deletedAt && String(r.payload.templateID ?? '').toLowerCase() === id)
        .sort((a, b) => Number(a.payload.position ?? 0) - Number(b.payload.position ?? 0))
        .map((r) => {
          const p = r.payload;
          const reps = p.repMin === p.repMax ? `${p.repMin}` : `${p.repMin}–${p.repMax}`;
          const w = p.weightValue ? ` @ ${p.weightValue} ${p.weightUnit ?? ''}`.trimEnd() : '';
          const name = names.get(String(p.exerciseID ?? '').toLowerCase()) || String(p.displayName ?? 'Exercise');
          return `${p.setCount} × ${reps}${w} ${name}${p.note ? ` (${p.note})` : ''}`;
        });
      return { id, name: String(t.payload.name ?? 'Lift template'), position: Number(t.payload.position ?? 0), slots };
    });
}

type TemplateExercise = { name: string; sets: number; reps: number; repsMax: number | null; note: string | null };

/**
 * Every Lift template with its exercises, as the App API lists a planned workout's: sets × reps and the template's
 * load and note.
 */
export async function liftTemplateExercises(): Promise<{ name: string; exercises: TemplateExercise[] }[]> {
  const rows = (await sql`
    SELECT entity, id, payload FROM lift_rows
    WHERE deleted_at IS NULL AND entity IN ('template', 'templateExercise', 'exercise')`) as { entity: string; id: string; payload: Record<string, unknown> }[];
  const names = new Map(rows.filter((r) => r.entity === 'exercise').map((r) => [String(r.id).toLowerCase(), String(r.payload.name ?? '')]));
  return rows
    .filter((r) => r.entity === 'template' && !r.payload.deletedAt)
    .map((t) => {
      const id = String(t.id).toLowerCase();
      const exercises = rows
        .filter((r) => r.entity === 'templateExercise' && !r.payload.deletedAt && String(r.payload.templateID ?? '').toLowerCase() === id)
        .sort((a, b) => Number(a.payload.position ?? 0) - Number(b.payload.position ?? 0))
        .map((r): TemplateExercise => {
          const p = r.payload;
          const repMin = Number(p.repMin ?? 0) || 1;
          const repMax = Number(p.repMax ?? repMin) || repMin;
          const load = p.weightValue ? `${p.weightValue} ${p.weightUnit ?? ''}`.trim() : null;
          return {
            name: names.get(String(p.exerciseID ?? '').toLowerCase()) || String(p.displayName ?? 'Exercise'),
            sets: Number(p.setCount ?? 1) || 1,
            reps: repMin,
            repsMax: repMax > repMin ? repMax : null,
            note: [load, p.note ? String(p.note) : null].filter(Boolean).join(' · ') || null,
          };
        });
      return { name: String(t.payload.name ?? ''), exercises };
    })
    .filter((t) => t.name && t.exercises.length > 0);
}

/** The workout library: distinct planned workouts from the plan history, and the Lift templates. */
export async function loadLibrary(userId: string): Promise<LibraryItem[]> {
  const [rows, templates] = await Promise.all([
    sql`
      SELECT a.id, a.scheduled_date, a.title, a.activity_type, a.workout_type, a.intensity, a.duration, a.tss, a.description
      FROM training_plan_activities a JOIN training_plans p ON p.id = a.plan_id
      WHERE p.user_id = ${userId} AND a.activity_type <> 'rest'
      ORDER BY a.scheduled_date DESC LIMIT 1000` as Promise<Row[]>,
    liftTemplates().catch((e) => {
      console.error('Lift templates failed:', e);
      return [];
    }),
  ]);
  const plan = rows.map((r) => ({
    id: String(r.id),
    date: dayOf(r.scheduled_date),
    title: String(r.title),
    sport: String(r.activity_type ?? 'other'),
    workoutType: (r.workout_type as string) ?? null,
    intensity: (r.intensity as string) ?? null,
    duration: num(r.duration),
    tss: num(r.tss),
    description: (r.description as string) ?? null,
  }));
  return libraryFrom(plan, templates) as LibraryItem[];
}

/** Plan id for a week, creating an empty plan when the week has none (as queries.ts does for a move). */
async function ensurePlan(userId: string, weekStart: string): Promise<string> {
  const [p] = (await sql`
    INSERT INTO training_plans (id, user_id, week_start_date, week_end_date, plan_content, ai_model, status)
    VALUES (${crypto.randomUUID()}, ${userId}, ${weekStart}, ${addDays(weekStart, 6)}, '', 'web', 'active')
    ON CONFLICT (user_id, week_start_date) DO UPDATE SET updated_at = NOW()
    RETURNING id`) as Row[];
  return String(p.id);
}

/**
 * Adds a planned workout on `date` from a library item. The item is read again from the database (never from the
 * client), and the new row is marked edited, so a plan re-import keeps it. Returns the new workout id.
 */
export async function addFromLibrary(userId: string, itemId: string, date: string): Promise<string> {
  const [kind, ref] = [itemId.slice(0, itemId.indexOf(':')), itemId.slice(itemId.indexOf(':') + 1)];
  let fields: { sport: string; title: string; workoutType: string | null; intensity: string | null; duration: number | null; tss: number | null; description: string | null };
  if (kind === 'plan') {
    const [r] = (await sql`
      SELECT a.title, a.activity_type, a.workout_type, a.intensity, a.duration, a.tss, a.description
      FROM training_plan_activities a JOIN training_plans p ON p.id = a.plan_id
      WHERE a.id = ${ref} AND p.user_id = ${userId}`) as Row[];
    if (!r) throw new Error('library workout not found');
    fields = {
      sport: String(r.activity_type),
      title: String(r.title),
      workoutType: (r.workout_type as string) ?? null,
      intensity: (r.intensity as string) ?? null,
      duration: num(r.duration),
      tss: num(r.tss),
      description: (r.description as string) ?? null,
    };
  } else if (kind === 'lift') {
    const t = (await liftTemplates()).find((x) => x.id === ref.toLowerCase());
    if (!t) throw new Error('Lift template not found');
    fields = {
      sport: 'strength',
      title: `🏋️ Strength — ${t.name}`,
      workoutType: /dumbbell|hotel/i.test(t.name) ? 'strength-dumbbell' : 'strength-heavy',
      intensity: 'strength',
      duration: 45,
      tss: null,
      description: [`Lift template "${t.name}".`, ...t.slots].join('\n'),
    };
  } else {
    throw new Error('bad library item');
  }
  const planId = await ensurePlan(userId, mondayOf(date));
  const id = crypto.randomUUID();
  await sql`
    INSERT INTO training_plan_activities
      (id, plan_id, activity_type, title, description, scheduled_date, duration, intensity, workout_type, tss, status, change_source, sort_order, edited_at)
    VALUES (${id}, ${planId}, ${fields.sport}, ${fields.title}, ${fields.description}, ${date}, ${fields.duration},
            ${fields.intensity}, ${fields.workoutType}, ${fields.tss}, 'planned', ${planSource()},
            (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM training_plan_activities WHERE plan_id = ${planId} AND scheduled_date = ${date}),
            NOW())`;
  return id;
}

/** Stores a new workout from the calendar ("+" on a day). `w` comes from cleanNewWorkout (src/lib/plan/create.mjs). */
export type WorkoutInput = {
  sport: string; date: string; startTime: string | null; title: string; duration: number | null; distance: number | null;
  tss: number | null; intensity: string | null; description: string | null; steps: Record<string, unknown> | null; workoutType: string | null;
};

export async function createWorkout(userId: string, w: WorkoutInput): Promise<string> {
  const planId = await ensurePlan(userId, mondayOf(w.date));
  const id = crypto.randomUUID();
  await sql`
    INSERT INTO training_plan_activities
      (id, plan_id, activity_type, title, description, scheduled_date, start_time, duration, distance, intensity, workout_type, tss, steps, status, change_source, sort_order, edited_at)
    VALUES (${id}, ${planId}, ${w.sport}, ${w.title}, ${w.description}, ${w.date}, ${w.startTime}, ${w.duration}, ${w.distance},
            ${w.intensity}, ${w.workoutType}, ${w.tss}, ${w.steps ? JSON.stringify(w.steps) : null}::jsonb, 'planned', ${planSource()},
            (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM training_plan_activities WHERE plan_id = ${planId} AND scheduled_date = ${w.date}),
            NOW())`;
  return id;
}

/**
 * Changes a planned workout the user owns (the modal's Edit). A new day moves it to that week's plan. edited_at marks
 * it as changed on the web, so a later plan import keeps this version. An empty distance keeps the stored one.
 * Returns the old and new day, or null when there is no such workout.
 */
export async function updateWorkout(userId: string, id: string, w: WorkoutInput): Promise<{ from: string; to: string } | null> {
  const [r] = (await sql`
    SELECT a.scheduled_date FROM training_plan_activities a JOIN training_plans p ON p.id = a.plan_id
    WHERE a.id = ${id} AND p.user_id = ${userId}`) as Row[];
  if (!r) return null;
  const from = dayOf(r.scheduled_date);
  const planId = await ensurePlan(userId, mondayOf(w.date));
  await sql`
    UPDATE training_plan_activities SET
      plan_id = ${planId}, activity_type = ${w.sport}, title = ${w.title}, description = ${w.description},
      scheduled_date = ${w.date}, start_time = ${w.startTime}, duration = ${w.duration},
      -- A new start or length ends at start + length (the calendar event too); the old end would be off, or before
      -- the start. Postgres reads the old row on the right, so this compares with what was stored.
      end_time = CASE WHEN start_time IS NOT DISTINCT FROM ${w.startTime} AND duration IS NOT DISTINCT FROM ${w.duration}::int
                      THEN end_time END,
      distance = COALESCE(${w.distance}, distance), intensity = ${w.intensity}, tss = ${w.tss},
      steps = ${w.steps ? JSON.stringify(w.steps) : null}::jsonb,
      -- A bank workout's type comes from its steps. A workout without steps keeps a non-bank type (strength-heavy),
      -- but loses a bank type, so the rotation does not count a workout that no longer has the steps.
      workout_type = COALESCE(${w.workoutType}, CASE WHEN workout_type ~ '^(run|ride)-(threshold|vo2|tempo|test)' THEN NULL ELSE workout_type END),
      change_source = ${planSource()}, edited_at = NOW(), updated_at = NOW()
    WHERE id = ${id}`;
  await followWorkoutInLift(id);
  return { from, to: w.date };
}

/**
 * Converts a planned run owned by `userId` into an equivalent-duration Zwift ride (keeping quality bank & level, or
 * turning easy/long runs into steady Z2). Returns the workout date and new title, or null if not found / not a run.
 */
export async function swapRunToZwift(userId: string, id: string): Promise<{ date: string; title: string } | null> {
  const [r] = (await sql`
    SELECT a.id, a.scheduled_date, a.activity_type, a.title, a.description, a.duration, a.intensity, a.workout_type, a.steps
    FROM training_plan_activities a JOIN training_plans p ON p.id = a.plan_id
    WHERE a.id = ${id} AND p.user_id = ${userId}`) as Row[];
  if (!r) return null;
  const next = swapRunToZwiftFields({
    activity_type: r.activity_type as string | null,
    title: r.title as string | null,
    description: r.description as string | null,
    duration: num(r.duration),
    intensity: r.intensity as string | null,
    workout_type: r.workout_type as string | null,
    steps: (r.steps as Record<string, unknown> | null) ?? null,
  });
  if (!next) return null;
  await sql`
    UPDATE training_plan_activities SET
      activity_type = ${next.activityType},
      title = ${next.title},
      description = ${next.description},
      duration = ${next.duration},
      intensity = ${next.intensity},
      workout_type = ${next.workoutType},
      tss = ${next.tss},
      steps = ${JSON.stringify(next.steps)}::jsonb,
      adapted_from = ${JSON.stringify(next.adaptedFrom)}::jsonb,
      change_source = ${planSource()},
      edited_at = NOW(),
      updated_at = NOW()
    WHERE id = ${id}`;
  return { date: dayOf(r.scheduled_date), title: next.title };
}

/** Copies one planned workout the user owns to another day (the calendar's Copy and Paste). Returns the new id. */
export async function duplicateWorkout(userId: string, id: string, date: string): Promise<string | null> {
  const [r] = (await sql`
    SELECT a.* FROM training_plan_activities a JOIN training_plans p ON p.id = a.plan_id
    WHERE a.id = ${id} AND p.user_id = ${userId}`) as Row[];
  if (!r) return null;
  const planId = await ensurePlan(userId, mondayOf(date));
  const copy = crypto.randomUUID();
  await sql`
    INSERT INTO training_plan_activities
      (id, plan_id, activity_type, title, description, scheduled_date, start_time, end_time, duration, distance, intensity,
       workout_type, tss, why, steps, status, change_source, sort_order, edited_at)
    VALUES (${copy}, ${planId}, ${r.activity_type}, ${r.title}, ${r.description}, ${date}, ${r.start_time}, ${r.end_time},
            ${r.duration}, ${r.distance}, ${r.intensity}, ${r.workout_type}, ${r.tss}, ${r.why},
            ${r.steps ? JSON.stringify(r.steps) : null}::jsonb, 'planned', ${planSource()},
            (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM training_plan_activities WHERE plan_id = ${planId} AND scheduled_date = ${date}),
            NOW())`;
  return copy;
}

/** users.settings, for the weather location. */
export async function userSettings(userId: string): Promise<Record<string, unknown>> {
  const [u] = (await sql`SELECT settings FROM users WHERE id = ${userId}`) as Row[];
  return (u?.settings as Record<string, unknown>) ?? {};
}

/** Ids of the week's workouts that came from plans/<week>.json, for the remove notice on the week board. */
export async function importedIds(userId: string, weekStart: string): Promise<string[]> {
  const rows = (await sql`
    SELECT a.id FROM training_plan_activities a JOIN training_plans p ON p.id = a.plan_id
    WHERE p.user_id = ${userId} AND p.week_start_date = ${weekStart} AND a.source_key IS NOT NULL`) as Row[];
  return rows.map((r) => String(r.id));
}

/**
 * Deletes one planned workout the user owns. Returns its day ('YYYY-MM-DD') and the deleted row (for Undo,
 * restoreWorkout), or null when there was no such workout.
 */
export async function removeWorkout(userId: string, id: string): Promise<{ date: string; row: Record<string, unknown> } | null> {
  const rows = (await sql`
    DELETE FROM training_plan_activities a USING training_plans p
    WHERE a.id = ${id} AND p.id = a.plan_id AND p.user_id = ${userId}
      -- The change log's source for this delete (a delete has no row to carry it; change-source.mjs).
      AND set_config('coach.change_source', ${planSource()}, true) IS NOT NULL
    RETURNING to_jsonb(a.*) AS row, a.scheduled_date`) as Row[];
  if (!rows[0]) return null;
  const row = rows[0].row as Record<string, unknown>;
  await removeFromLift(row.lift_session_id as string | null);
  return { date: dayOf(rows[0].scheduled_date), row };
}

/** Puts a deleted workout back as it was (the Undo of a delete). Only into a plan the user owns. */
export async function restoreWorkout(userId: string, row: Record<string, unknown>): Promise<string | null> {
  const rows = (await sql`
    INSERT INTO training_plan_activities
    SELECT r.* FROM jsonb_populate_record(NULL::training_plan_activities, ${JSON.stringify({ ...row, change_source: planSource() })}::jsonb) r
    WHERE EXISTS (SELECT 1 FROM training_plans p WHERE p.id = r.plan_id AND p.user_id = ${userId})
    ON CONFLICT (id) DO NOTHING
    RETURNING scheduled_date`) as Row[];
  if (!rows[0]) return null;
  await followWorkoutInLift(String(row.id), { restore: true });
  return dayOf(rows[0].scheduled_date);
}

/** Where the calendar data starts and where the plan ends ('YYYY-MM-DD' each, or null when there is none). */
export type DataBounds = { earliest: string | null; planEnd: string | null };

/**
 * The first day with data (a Strava activity, a plan workout or a Lift session) and the last planned day. The
 * continuous calendar stops loading at `earliest`. One query.
 */
export async function dataBounds(userId: string): Promise<DataBounds> {
  const [r] = (await sql`
    SELECT LEAST(
             (SELECT to_char(min(start_date_local), 'YYYY-MM-DD') FROM strava_activities WHERE user_id = ${userId}),
             (SELECT to_char(min(a.scheduled_date), 'YYYY-MM-DD')
                FROM training_plan_activities a JOIN training_plans p ON p.id = a.plan_id WHERE p.user_id = ${userId}),
             (SELECT min(payload ->> 'day') FROM lift_rows
                WHERE entity = 'session' AND deleted_at IS NULL AND payload ->> 'day' ~ '^\\d{4}-\\d{2}-\\d{2}$')
           ) AS earliest,
           (SELECT to_char(max(a.scheduled_date), 'YYYY-MM-DD')
              FROM training_plan_activities a JOIN training_plans p ON p.id = a.plan_id WHERE p.user_id = ${userId}) AS plan_end`) as Row[];
  return { earliest: toDay(r?.earliest), planEnd: toDay(r?.plan_end) };
}
