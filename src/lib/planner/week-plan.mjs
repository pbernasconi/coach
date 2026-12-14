// @ts-check
// The short week Claude writes (prompts/week.md) and the plan JSON Coach stores. Claude names a session ("run-vo2-b",
// 60 min, why) and Coach writes the rest: title, workoutType, bank workout, Lift template, start and end of every
// session of the day's block. So Claude writes about 2,000 tokens, not 4,000, and can't overlap two sessions. Pure.

import { placedDaysOf } from '../plan/day-blocks.mjs';
import { addDays, sportOf } from '../plan/week.mjs';
import { BANK, bankWorkout } from '../workouts/bank.mjs';
import { ROUTINES } from './routines.mjs';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** @type {Record<string, { template: string, workoutType: string }>} */
const LIFTS = {
  'heavy-barbell': { template: 'Heavy barbell', workoutType: 'strength-heavy' },
  upper: { template: 'Upper (dumbbells)', workoutType: 'strength-dumbbell' },
  'travel-dumbbells': { template: 'Travel arms-first (dumbbells)', workoutType: 'strength-dumbbell' },
  'travel-bands': { template: 'Travel arms-first (bands)', workoutType: 'strength-dumbbell' },
  'hotel-gym': { template: 'Hotel gym (dumbbells)', workoutType: 'strength-dumbbell' },
};

/** @type {Record<string, { title: string, workoutType: string }>} */
const OTHER = {
  'ski-tour': { title: '🎿 Ski tour', workoutType: 'ski-tour' },
  hike: { title: '🥾 Hike', workoutType: 'recovery' },
  swim: { title: '🏊 Swim', workoutType: 'swim' },
  yoga: { title: '🧘 Yoga', workoutType: 'yoga' },
};

const SESSIONS = [
  ...['run', 'ride'].flatMap((sport) => Object.keys(BANK).filter((b) => b !== 'test-10k' || sport === 'run').map((b) => `${sport}-${b}`)),
  ...Object.keys(LIFTS), ...Object.keys(ROUTINES), ...Object.keys(OTHER),
];

const hhmm = (/** @type {number} */ m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const words = (/** @type {unknown} */ v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const list = (/** @type {unknown} */ v) => (Array.isArray(v) ? v : []);
const int = (/** @type {unknown} */ v, /** @type {number} */ fallback) => (Number.isFinite(Number(v)) && v != null ? Math.max(0, Math.round(Number(v))) : fallback);

/**
 * One session as a plan event without its times, or null when the name is not one Coach knows.
 * @param {any} x { s, min, why, level?, reps?, topMin?, indoor?, note? }
 * @returns {Record<string, unknown> | null}
 */
function eventOf(x) {
  const s = String(x?.s ?? '');
  const base = { ...(words(x?.why) ? { why: words(x.why) } : {}), ...(words(x?.note) ? { description: words(x.note) } : {}) };
  if (Object.hasOwn(ROUTINES, s)) return { ...base, routine: s };
  if (Object.hasOwn(LIFTS, s)) return { ...base, title: `🏋️ ${LIFTS[s].template}`, workoutType: LIFTS[s].workoutType, liftTemplate: LIFTS[s].template };
  if (Object.hasOwn(OTHER, s)) return { ...base, ...OTHER[s] };
  if (!SESSIONS.includes(s)) return null;
  const sport = s.startsWith('ride-') ? 'ride' : 'run';
  const bank = s.slice(sport.length + 1);
  const opts = bank === 'easy' ? { reps: int(x.reps, 0) } : bank === 'long' ? { topMin: int(x.topMin, 20) } : {};
  const w = bankWorkout(bank, sport, int(x.level, 0), int(x.min, 45), opts);
  const where = x.indoor === true ? (sport === 'ride' ? 'Zwift: ' : 'Treadmill: ') : '';
  return {
    ...base,
    title: `${sport === 'ride' ? '🚴' : '🏃'} ${where}${w.name}`,
    workoutType: bank !== 'easy' ? s : sport === 'ride' ? 'ride-z2' : 'run-easy',
    workout: { bank, level: w.level, ...opts },
  };
}

/**
 * The plan with what Claude sent applied: each day it sent replaces that day, and the other days stay as they were in
 * `base` (the plan before a fix or a change), with Paolo's own edits. Without a base it is the whole week.
 * `partial`: the week is still being written, so a half-written day is left out, not a problem.
 * @param {any} base  a plan JSON or null
 * @param {any} input  the submit_week input: { notes, decisions, days, headline, watch, floor }
 * @param {string} weekStart  the Monday
 * @param {{ partial?: boolean }} [opts]
 * @returns {{ plan: any, problems: string[] }}
 */
export function applyWeek(base, input, weekStart, { partial = false } = {}) {
  // Seen once (2026-12-13): the tool call's own markup ended up inside `headline`, and `days` with it.
  if (!partial && /<\/?[a-z_]+( name=|>)/i.test(JSON.stringify(input ?? {}))) {
    return { plan: base, problems: ['A field has markup in it ("<…>"), so nothing was read. Send every field again, as plain text.'] };
  }
  /** @type {string[]} */
  const problems = [];
  /** @type {Map<string, { events: any[], rest: any[] }>} */
  const sent = new Map();
  for (const d of list(input?.days)) {
    const i = DAYS.indexOf(String(d?.day ?? '').slice(0, 3));
    if (i < 0) {
      problems.push(`day "${d?.day}" is not one of ${DAYS.join(', ')}.`);
      continue;
    }
    const date = addDays(weekStart, i);
    const sessions = list(d.do);
    if (!sessions.length) {
      if (words(d.rest)) sent.set(date, { events: [], rest: [{ day: date, reason: words(d.rest) }] });
      else problems.push(`${d.day} needs "do" or "rest".`);
      continue;
    }
    const t = /^(\d{1,2}):(\d{2})$/.exec(String(d.at ?? ''));
    if (!t || Number(t[1]) > 23 || Number(t[2]) > 59) {
      problems.push(`${d.day} needs "at", the start of its block (HH:MM).`);
      continue;
    }
    let at = Number(t[1]) * 60 + Number(t[2]);
    /** @type {any[]} */
    const events = [];
    for (const x of sessions) {
      const min = int(x?.min, 0);
      const e = eventOf(x);
      if (!e) problems.push(`${d.day}: "${x?.s}" is not a session. Use one of ${SESSIONS.join(', ')}.`);
      else if (min < 5) problems.push(`${d.day} ${x.s} needs "min".`);
      else if (at + min >= 24 * 60) problems.push(`${d.day} ${x.s} ends after midnight.`);
      else events.push({ ...e, start: `${date}T${hhmm(at)}:00`, end: `${date}T${hhmm(at + min)}:00` });
      at += min;
    }
    sent.set(date, { events, rest: [] });
  }
  if (!partial && !list(input?.days).length) problems.push(base?.events?.length ? '"days" is empty: send the days that change, each one whole.' : '"days" is empty: send Monday to Sunday.');

  const kept = (/** @type {any[]} */ xs, /** @type {(x: any) => unknown} */ day) => list(xs).filter((x) => !sent.has(String(day(x) ?? '').slice(0, 10)));
  const new_ = [...sent.values()];
  const review = {
    headline: words(input?.headline) ?? base?.review?.headline ?? null,
    reasoning: list(input?.notes).filter(words).length ? list(input.notes).filter(words) : base?.review?.reasoning ?? [],
    decisions: list(input?.decisions).some((x) => words(x?.title)) ? list(input.decisions).filter((x) => words(x?.title)) : base?.review?.decisions ?? [],
    watch: Array.isArray(input?.watch) ? input.watch.filter(words) : base?.review?.watch ?? [],
  };
  const floor = words(input?.floor);
  const plan = {
    ...(base ?? {}),
    weekStart,
    weekEnd: addDays(weekStart, 6),
    context: floor ? [`Floor week: ${floor}`] : base?.context ?? [],
    rest: [...kept(base?.rest, (r) => r?.day), ...new_.flatMap((d) => d.rest)].sort((a, b) => String(a.day).localeCompare(String(b.day))),
    events: [...kept(base?.events, (e) => e?.start), ...new_.flatMap((d) => d.events)].sort((a, b) => String(a.start).localeCompare(String(b.start))),
    review,
    // A day Claude writes again is no longer the one Paolo arranged.
    ...(placedDaysOf(base).length ? { placedDays: placedDaysOf(base).filter((d) => !sent.has(d)) } : {}),
  };
  return { plan, problems: partial ? [] : problems };
}

/**
 * The week so far from a submit_week input that is still streaming in: the last session may be half written ("min": 6
 * of 60), so it waits. The words (notes, decisions) come as they are written.
 * @param {any} base @param {any} snapshot @param {string} weekStart
 */
export function weekSoFar(base, snapshot, weekStart) {
  const days = list(snapshot?.days);
  const last = days.at(-1);
  // Nothing after `days` yet: its last day is still open.
  const open = last && snapshot.headline == null;
  const whole = open ? [...days.slice(0, -1), ...(list(last.do).length > 1 ? [{ ...last, do: last.do.slice(0, -1) }] : [])] : days;
  return applyWeek(base, { ...snapshot, days: whole }, weekStart, { partial: true }).plan;
}

/** The session name of a plan event (the reverse of eventOf), or its title for one that has none. @param {any} e */
function nameOf(e) {
  if (e?.routine) return String(e.routine);
  const lift = Object.entries(LIFTS).find(([, l]) => l.template === e?.liftTemplate);
  if (lift) return lift[0];
  const bank = e?.workout?.bank;
  const sport = sportOf(e ?? {});
  if (bank && (sport === 'run' || sport === 'ride')) return `${sport}-${bank}`;
  const other = Object.entries(OTHER).find(([, o]) => o.workoutType === e?.workoutType);
  return other ? other[0] : String(e?.title ?? 'session').slice(0, 60);
}

/**
 * A plan as short lines for a change ("Mon 06:45 run-easy 25 min, heavy-barbell 65 min (first lift early)").
 * @param {any} plan @param {string} weekStart
 */
export function weekText(plan, weekStart) {
  const clock = (/** @type {unknown} */ s) => Number(String(s).slice(11, 13)) * 60 + Number(String(s).slice(14, 16));
  return DAYS.map((day, i) => {
    const date = addDays(weekStart, i);
    const on = list(plan?.events).filter((e) => String(e?.start ?? '').startsWith(date)).sort((a, b) => String(a.start).localeCompare(String(b.start)));
    if (!on.length) return `${day}: rest`;
    return `${day} at ${String(on[0].start).slice(11, 16)}: ${on.map((e) => {
      const w = e.workout ?? {};
      const opts = [w.level && `level ${w.level}`, w.reps && `reps ${w.reps}`, w.topMin && `topMin ${w.topMin}`, /zwift|treadmill/i.test(String(e.title)) && 'indoor'].filter(Boolean);
      return `${nameOf(e)} ${clock(e.end) - clock(e.start)} min${opts.length ? ` [${opts.join(', ')}]` : ''}${e.why ? ` (${e.why})` : ''}`;
    }).join(' + ')}`;
  }).join('\n');
}

/** The submit_week tool. Its input is checked in code (applyWeek, proposal.mjs, rules.mjs), so the schema stays loose. */
export const SUBMIT_WEEK = {
  name: 'submit_week',
  description: 'Hand in the week for Paolo to review, or the days that change. Returns "Saved" or the problems to fix.',
  eager_input_streaming: true,
  input_schema: {
    type: 'object',
    properties: {
      notes: { type: 'array', items: { type: 'string' } },
      decisions: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, why: { type: 'string' }, tradeoff: { type: 'string' } }, required: ['title'] } },
      minutes: { type: 'array', items: { type: 'integer' }, description: 'Total minutes of each day, Monday to Sunday.' },
      days: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            day: { type: 'string', enum: DAYS },
            at: { type: 'string', description: 'HH:MM, the local start of the block.' },
            rest: { type: 'string', description: 'Why the day has no training.' },
            do: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  s: { type: 'string' }, min: { type: 'integer' }, why: { type: 'string' }, level: { type: 'integer' }, reps: { type: 'integer' },
                  topMin: { type: 'integer' }, indoor: { type: 'boolean' }, note: { type: 'string' },
                },
                required: ['s', 'min', 'why'],
              },
            },
          },
          required: ['day'],
        },
      },
      headline: { type: 'string' },
      watch: { type: 'array', items: { type: 'string' } },
      floor: { type: 'string', description: 'Only for a floor week: why.' },
    },
    // In writing order: Claude writes the required fields first, and Paolo should see the notes within a second.
    required: ['notes', 'decisions', 'minutes', 'days', 'headline'],
  },
};
