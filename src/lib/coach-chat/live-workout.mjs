// @ts-check
// The workout Paolo is doing right now in Lift, as text for the Coach chat (lift/COACH-CHAT.md, "Workout in progress").
// Lift pushes the session, its exercises and each set as he logs it (lift/SYNC.md), so a session with a start and no
// finish is the one under way. Pure: live-workout.ts reads the rows. node --test (live-workout.test.mjs).

import { buildModel } from '../lift-dashboard/stats.mjs';

/** A started, unfinished session older than this is one he forgot to finish, not one under way. */
export const LIVE_MAX_HOURS = 6;

/** @param {unknown} v */
const ms = (v) => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : null;
};
/** @param {unknown} v */
const isDeleted = (v) => v !== null && v !== undefined;

/**
 * The session under way: started, not finished, not deleted, started in the last LIVE_MAX_HOURS. The newest wins.
 * @param {Record<string, unknown>[]} sessions  session payloads
 * @param {number} nowMs
 * @returns {Record<string, unknown> | null}
 */
export function activeSession(sessions, nowMs) {
  const live = sessions.filter((s) => {
    const start = ms(s.startedAt);
    return start !== null && !s.finishedAt && !isDeleted(s.deletedAt) && start <= nowMs + 60_000 && nowMs - start <= LIVE_MAX_HOURS * 3_600_000;
  });
  live.sort((a, b) => (ms(b.startedAt) ?? 0) - (ms(a.startedAt) ?? 0));
  return live[0] ?? null;
}

/** "1:09" from seconds. @param {number} s */
export function clock(s) {
  const m = Math.max(0, Math.floor(s / 60));
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

/** @param {number} t @param {string} timeZone */
const hm = (t, timeZone) =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(new Date(t));

/** @param {number} n */
const kg = (n) => String(Math.round(n * 100) / 100);

/**
 * One set: "W1 done 5 × 60 kg", "2 planned 5 × 100 kg", "3 done 6 × 100 kg (target 5 × 100 kg) RPE 8".
 * @param {import('../lift-dashboard/stats.mjs').FlatSet} s @param {string} label @param {string | null} loadMode
 */
function setLine(s, label, loadMode) {
  const bw = loadMode === 'bodyweight';
  /** @param {number | null} w */
  const load = (w) => (bw ? (w ? `BW + ${kg(w)} ${s.unit}` : 'BW') : w === null ? null : `${kg(w)} ${s.unit}`);
  const reps = s.targetReps ?? (s.targetRepMin !== null && s.targetRepMax !== null && s.targetRepMax !== s.targetRepMin ? `${s.targetRepMin}-${s.targetRepMax}` : s.targetRepMin);
  const target = [reps === null ? null : `${reps}`, load(s.targetWeight)].filter(Boolean).join(' × ');
  if (s.status === 'done') {
    const did = [s.reps === null ? null : `${s.reps}`, load(s.weight)].filter(Boolean).join(' × ');
    const off = target && target !== did ? ` (target ${target})` : '';
    return `${label} done ${did || 'logged'}${off}${s.rpe ? ` RPE ${s.rpe}` : ''}${s.note ? ` "${s.note}"` : ''}`;
  }
  return `${label} ${s.status}${target ? ` ${target}` : ''}`;
}

/**
 * The live workout as text, or null when nothing is under way.
 * @param {{ sessions: Record<string, unknown>[], sessionExercises: Record<string, unknown>[], sets: Record<string, unknown>[],
 *   exercises: Record<string, unknown>[], events?: Record<string, unknown>[], nowMs: number, timeZone: string, planId?: string | null }} p
 * @returns {{ sessionId: string, text: string } | null}
 */
export function liveWorkoutText({ sessions, sessionExercises, sets, exercises, events = [], nowMs, timeZone, planId = null }) {
  const session = activeSession(sessions, nowMs);
  if (!session) return null;
  const model = buildModel({ sessions: [session], sessionExercises, sets, exercises });
  const sessionId = String(session.id).toLowerCase();
  const s = model.sessions.get(sessionId);
  if (!s) return null;
  const started = /** @type {number} */ (ms(session.startedAt));
  const pausedAt = ms(session.pausedAt);
  const pausedNow = pausedAt !== null ? Math.max(0, nowMs - pausedAt) / 1000 : 0;
  const elapsed = (nowMs - started) / 1000 - s.pausedSeconds - pausedNow;
  const mine = events.filter((e) => String(e.sessionID ?? '').toLowerCase() === sessionId && !isDeleted(e.deletedAt));
  const lastSet = Math.max(-Infinity, ...mine.filter((e) => e.kind === 'setLogged').map((e) => ms(e.occurredAt) ?? -Infinity));

  const exs = [...model.sessionExercises.values()].sort((a, b) => a.position - b.position);
  const all = model.sets;
  const working = all.filter((x) => x.kind !== 'warmUp');
  const done = working.filter((x) => x.status === 'done').length;
  const head = [
    `${s.title || 'Workout'} in Lift (session ${sessionId}${planId ? `, plan workout ${planId}` : ''}), started ${hm(started, timeZone)}, ${clock(elapsed)} of training so far`,
    pausedAt !== null ? `PAUSED since ${hm(pausedAt, timeZone)}` : 'running now',
    Number.isFinite(lastSet) ? `last set logged ${hm(lastSet, timeZone)} (${Math.max(0, Math.round((nowMs - lastSet) / 60000))} min ago)` : 'no set logged yet',
  ].join('; ');
  const lines = [`${head}.`, `Working sets: ${done} of ${working.length} done.`];
  if (s.warmUp) {
    const left = s.warmUp.filter((/** @type {{ done: boolean }} */ w) => !w.done).map((/** @type {{ text: string }} */ w) => w.text);
    lines.push(`Warm-up checklist: ${left.length ? `${s.warmUp.length - left.length} of ${s.warmUp.length} ticked, left: ${left.join(', ')}` : 'all ticked'}.`);
  }
  exs.forEach((e, i) => {
    const mineSets = all.filter((x) => x.sessionExerciseId === e.id).sort((a, b) => a.position - b.position);
    let n = 0;
    let w = 0;
    const parts = mineSets.map((x) => setLine(x, x.kind === 'warmUp' ? `W${(w += 1)}` : `${(n += 1)}${x.kind === 'drop' ? ' (drop)' : x.kind === 'failure' ? ' (to failure)' : ''}`, e.loadMode));
    const left = mineSets.filter((x) => x.status === 'planned').length;
    const state = !mineSets.length ? 'no sets' : left === 0 ? 'finished' : mineSets.some((x) => x.status !== 'planned') ? 'started' : 'not started';
    const rest = e.restSeconds ? `, rest ${Math.floor(e.restSeconds / 60)}:${String(Math.round(e.restSeconds % 60)).padStart(2, '0')}` : '';
    lines.push(`${i + 1}. ${e.name} [${state}${rest}]${e.note ? ` "${e.note}"` : ''}: ${parts.join('; ') || 'no sets'}`);
  });
  if (!exs.length) lines.push('No exercises in it yet.');
  return { sessionId, text: lines.join('\n') };
}

/**
 * The workout under way for the chat: its text, and the plan workout it is (the one Lift planned it for, else today's
 * gym lift with the same title, else today's only gym lift), whose state in <plan> then reads IN PROGRESS.
 * @param {Omit<Parameters<typeof liveWorkoutText>[0], 'nowMs' | 'timeZone' | 'planId'>} data
 * @param {{ id: string, date: string, title: string, sport: string, liftSessionId?: string | null }[]} rows
 * @param {string} today @param {string} timeZone @param {number} [nowMs]
 * @returns {{ sessionId: string, planId: string | null, text: string } | null}
 */
export function liveWorkout(data, rows, today, timeZone, nowMs = Date.now()) {
  const session = activeSession(data.sessions, nowMs);
  if (!session) return null;
  const id = String(session.id ?? '').toLowerCase();
  const title = String(session.title ?? '').trim().toLowerCase();
  const lifts = rows.filter((r) => r.date === today && r.sport === 'strength');
  const plan =
    rows.find((r) => r.liftSessionId && r.liftSessionId.toLowerCase() === id) ??
    lifts.find((r) => r.title.trim().toLowerCase() === title) ??
    (lifts.length === 1 ? lifts[0] : null);
  const live = liveWorkoutText({ ...data, nowMs, timeZone, planId: plan?.id ?? null });
  return live ? { ...live, planId: plan?.id ?? null } : null;
}
