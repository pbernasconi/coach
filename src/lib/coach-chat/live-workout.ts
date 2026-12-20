/**
 * The Lift workout under way, for the Coach chat's context (live-workout.mjs has the pure part). Lift pushes the
 * session and each set as Paolo logs it, so the rows are at most a few seconds behind the phone.
 */

import { sql } from '@/db';
import { LIVE_MAX_HOURS, type liveWorkoutText } from './live-workout.mjs';

type Row = { entity: string; payload: Record<string, unknown> };

export type LiveRows = Omit<Parameters<typeof liveWorkoutText>[0], 'nowMs' | 'timeZone' | 'planId'>;

/** The rows of the sessions started and not finished in the last LIVE_MAX_HOURS, or null when there are none. */
export async function loadLiveRows(nowMs: number): Promise<LiveRows | null> {
  const since = new Date(nowMs - LIVE_MAX_HOURS * 3_600_000).toISOString();
  const sessions = (await sql`
    SELECT entity, payload FROM lift_rows
     WHERE entity = 'session' AND deleted_at IS NULL AND updated_at >= ${since}
       AND coalesce(payload->>'startedAt', '') <> '' AND coalesce(payload->>'finishedAt', '') = ''`) as Row[];
  if (!sessions.length) return null;
  const ids = sessions.map((r) => String(r.payload.id ?? '').toLowerCase()).filter(Boolean);
  const exercises = (await sql`
    SELECT entity, payload FROM lift_rows
     WHERE entity = 'sessionExercise' AND deleted_at IS NULL AND lower(payload->>'sessionID') = ANY(${ids}::text[])`) as Row[];
  const seIds = exercises.map((r) => String(r.payload.id ?? '').toLowerCase()).filter(Boolean);
  const libIds = [...new Set(exercises.map((r) => String(r.payload.exerciseID ?? '').toLowerCase()).filter(Boolean))];
  const [sets, library, events] = await Promise.all([
    sql`SELECT entity, payload FROM lift_rows
         WHERE entity = 'set' AND deleted_at IS NULL AND lower(payload->>'sessionExerciseID') = ANY(${seIds}::text[])` as unknown as Promise<Row[]>,
    sql`SELECT entity, payload FROM lift_rows
         WHERE entity = 'exercise' AND deleted_at IS NULL AND id::text = ANY(${libIds}::text[])` as unknown as Promise<Row[]>,
    sql`SELECT entity, payload FROM lift_rows
         WHERE entity = 'workoutEvent' AND deleted_at IS NULL AND updated_at >= ${since}
           AND lower(payload->>'sessionID') = ANY(${ids}::text[])` as unknown as Promise<Row[]>,
  ]);
  const payloads = (rows: Row[]) => rows.map((r) => r.payload);
  return {
    sessions: payloads(sessions), sessionExercises: payloads(exercises), sets: payloads(sets),
    exercises: payloads(library), events: payloads(events),
  };
}
