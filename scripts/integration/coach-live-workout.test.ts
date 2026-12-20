// The Coach chat's live workout (src/lib/coach-chat/live-workout.ts) on a real Postgres: a Lift session started and
// not finished reads back with its exercises, sets and last logged set; a finished one does not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sql } from '@/db';
import { loadLiveRows } from '@/lib/coach-chat/live-workout';
import { liveWorkout } from '@/lib/coach-chat/live-workout.mjs';

const SID = 'a1a1a1a1-0000-4000-8000-000000000001';
const SE = 'a1a1a1a1-0000-4000-8000-000000000002';
const SET = 'a1a1a1a1-0000-4000-8000-000000000003';
const EX = 'a1a1a1a1-0000-4000-8000-000000000004';
const EV = 'a1a1a1a1-0000-4000-8000-000000000005';
const ids = [SID, SE, SET, EX, EV];

async function put(entity: string, id: string, payload: Record<string, unknown>) {
  await sql`INSERT INTO lift_rows (entity, id, payload, updated_at) VALUES (${entity}, ${id}, ${JSON.stringify(payload)}::jsonb, NOW())`;
}

test('a started, unfinished Lift session reads back as the live workout', async () => {
  await sql`DELETE FROM lift_rows WHERE id::text = ANY(${ids}::text[])`;
  const now = Date.now();
  const started = new Date(now - 40 * 60_000).toISOString();
  await put('session', SID, { id: SID.toUpperCase(), day: '2026-12-01', title: 'Heavy barbell', startedAt: started, finishedAt: null, pausedSeconds: 0, unitsAtLog: 'kg', deletedAt: null });
  await put('sessionExercise', SE, { id: SE.toUpperCase(), sessionID: SID.toUpperCase(), position: 0, exerciseID: EX.toUpperCase(), restSeconds: 180, deletedAt: null });
  await put('set', SET, { id: SET.toUpperCase(), sessionExerciseID: SE.toUpperCase(), position: 0, status: 'done', kind: 'working', unit: 'kg', targetReps: 5, targetWeight: 100, actualReps: 5, actualWeight: 100, deletedAt: null });
  await put('exercise', EX, { id: EX.toUpperCase(), name: 'Back squat', deletedAt: null });
  await put('workoutEvent', EV, { id: EV.toUpperCase(), sessionID: SID.toUpperCase(), kind: 'setLogged', occurredAt: new Date(now - 2 * 60_000).toISOString(), deletedAt: null });
  try {
    const rows = await loadLiveRows(now);
    assert.ok(rows);
    const live = liveWorkout(rows, [{ id: 'w1', date: '2026-12-01', title: 'Heavy barbell', sport: 'strength' }], '2026-12-01', 'UTC', now);
    assert.ok(live);
    assert.equal(live.planId, 'w1');
    assert.match(live.text, /Heavy barbell in Lift .*0:40 of training so far; running now; last set logged .* \(2 min ago\)/);
    assert.match(live.text, /1\. Back squat \[finished, rest 3:00\]: 1 done 5 × 100 kg/);

    await sql`UPDATE lift_rows SET payload = payload || ${JSON.stringify({ finishedAt: new Date(now).toISOString() })}::jsonb WHERE id = ${SID}`;
    assert.equal(await loadLiveRows(now), null);
  } finally {
    await sql`DELETE FROM lift_rows WHERE id::text = ANY(${ids}::text[])`;
  }
});
