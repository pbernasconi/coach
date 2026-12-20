import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeSession, liveWorkout, liveWorkoutText } from './live-workout.mjs';

const NOW = Date.parse('2026-12-01T22:05:00Z');
const SID = 'AAAAAAAA-0000-0000-0000-000000000001';
const session = (over = {}) => ({
  id: SID, day: '2026-12-01', title: 'Heavy barbell', startedAt: '2026-12-01T20:56:00Z', finishedAt: null,
  pausedSeconds: 60, unitsAtLog: 'kg', deletedAt: null, warmUpNote: '[x] Bike · 3 min\n[ ] Goblet squat · 8', ...over,
});
const se = (id, position, exerciseID, extra = {}) => ({ id, sessionID: SID, position, exerciseID, displayName: null, restSeconds: 180, deletedAt: null, ...extra });
const set = (id, seId, position, status, extra = {}) => ({
  id, sessionExerciseID: seId, position, status, kind: 'working', unit: 'kg', targetReps: 5, targetWeight: 100,
  actualReps: null, actualWeight: null, deletedAt: null, ...extra,
});
const data = () => ({
  sessions: [session()],
  sessionExercises: [se('se-1', 0, 'EX-1'), se('se-2', 1, 'EX-2', { loadMode: 'bodyweight', restSeconds: 90 })],
  sets: [
    set('s1', 'se-1', 0, 'done', { kind: 'warmUp', actualReps: 5, actualWeight: 60, targetWeight: 60 }),
    set('s2', 'se-1', 1, 'done', { actualReps: 6, actualWeight: 100, rpe: 8 }),
    set('s3', 'se-1', 2, 'done', { actualReps: 5, actualWeight: 100 }),
    set('s4', 'se-1', 3, 'planned'),
    set('s5', 'se-2', 0, 'planned', { targetReps: 8, targetWeight: null }),
  ],
  exercises: [{ id: 'ex-1', name: 'Back squat', deletedAt: null }, { id: 'ex-2', name: 'Pull-up', deletedAt: null }],
  events: [{ sessionID: SID, kind: 'setLogged', occurredAt: '2026-12-01T22:01:00Z', deletedAt: null }],
});

test('activeSession: started, unfinished, recent; finished or stale ones are not', () => {
  assert.equal(activeSession([session()], NOW)?.id, SID);
  assert.equal(activeSession([session({ finishedAt: '2026-12-01T22:00:00Z' })], NOW), null);
  assert.equal(activeSession([session({ startedAt: null })], NOW), null);
  assert.equal(activeSession([session({ startedAt: '2026-12-01T10:00:00Z' })], NOW), null);
  assert.equal(activeSession([session({ deletedAt: '2026-12-01T22:00:00Z' })], NOW), null);
});

test('liveWorkoutText: time, sets done vs planned, loads, what is left', () => {
  const live = liveWorkoutText({ ...data(), nowMs: NOW, timeZone: 'America/Los_Angeles', planId: 'w1' });
  assert.ok(live);
  assert.equal(live.sessionId, SID.toLowerCase());
  const t = live.text;
  assert.match(t, /^Heavy barbell in Lift \(session aaaaaaaa-0000-0000-0000-000000000001, plan workout w1\), started 12:56, 1:08 of training so far; running now; last set logged 14:01 \(4 min ago\)\./);
  assert.match(t, /Working sets: 2 of 4 done\./);
  assert.match(t, /Warm-up checklist: 1 of 2 ticked, left: Goblet squat · 8\./);
  assert.match(t, /1\. Back squat \[started, rest 3:00\]: W1 done 5 × 60 kg; 1 done 6 × 100 kg \(target 5 × 100 kg\) RPE 8; 2 done 5 × 100 kg; 3 planned 5 × 100 kg/);
  assert.match(t, /2\. Pull-up \[not started, rest 1:30\]: 1 planned 8 × BW/);
});

test('liveWorkoutText: a paused workout leaves the pause out of its time', () => {
  const d = data();
  d.sessions = [session({ pausedAt: '2026-12-01T21:55:00Z' })];
  const t = liveWorkoutText({ ...d, nowMs: NOW, timeZone: 'UTC' })?.text ?? '';
  assert.match(t, /0:58 of training so far; PAUSED since 21:55/);
});

test('liveWorkout: finds its plan workout by link, title, or the only lift today', () => {
  const rows = [
    { id: 'run', date: '2026-12-01', title: 'Easy run', sport: 'run' },
    { id: 'lift', date: '2026-12-01', title: 'Lift', sport: 'strength' },
  ];
  assert.equal(liveWorkout(data(), rows, '2026-12-01', 'UTC', NOW)?.planId, 'lift');
  const linked = [...rows, { id: 'other', date: '2026-11-30', title: 'X', sport: 'strength', liftSessionId: SID.toLowerCase() }];
  assert.equal(liveWorkout(data(), linked, '2026-12-01', 'UTC', NOW)?.planId, 'other');
  assert.equal(liveWorkout({ ...data(), sessions: [] }, rows, '2026-12-01', 'UTC', NOW), null);
});

test('planText marks the live workout IN PROGRESS; chatContext puts it after the time', async () => {
  const { planText } = await import('./changes.mjs');
  const { chatContext } = await import('./prompt.mjs');
  const row = { id: 'lift', date: '2026-12-01', startTime: null, title: 'Heavy barbell', sport: 'strength', workoutType: 'strength-heavy', intensity: null, duration: 75, status: 'done', state: 'done' };
  assert.match(planText([row], '2026-12-01', 'lift'), /\[IN PROGRESS in Lift now, see <workout_in_progress>\]/);
  assert.match(planText([row], '2026-12-01'), /\[DONE, marked done\]/);
  const ctx = chatContext({ today: '2026-12-01', time: '14:05', timeZone: 'UTC', plan: 'p', profileMd: 'x', live: 'Heavy barbell' });
  assert.match(ctx, /<\/now>\n\n<workout_in_progress>\nHeavy barbell\n<\/workout_in_progress>\n\n<plan>/);
});
