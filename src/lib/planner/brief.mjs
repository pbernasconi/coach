// @ts-check
// What the week planner reads: the athlete profile (profile.mjs) without the parts that don't change a week (90-day
// averages, lab results, the sets of past lifts, the Lift templates), and each day's free windows worked out in code.
// About 5,000 tokens instead of 13,000. The Coach chat still gets the whole profile. Pure.

import { meetingsOf } from '../plan/rules.mjs';
import { addDays } from '../plan/week.mjs';
import { wallOf } from '../plan/where.mjs';

const HOME_TZ = 'America/Los_Angeles';
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** Profile sections the planner doesn't need: Lift sets the loads, and goals.mjs has the goals. */
const DROP = /^## (Training Profile|Natural Weekly Rhythm|Lift templates|Lift sessions|Inferred Goals)/;
const FROM = 6 * 60;
const TO = 21 * 60;
/** A window shorter than this holds no session. */
const MIN = 40;

const hhmm = (/** @type {number} */ m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/**
 * Each day's free time between 06:00 and 21:00 around his meetings, on the clock of where he is.
 * @param {any} context the profile's JSON
 * @param {string} weekStart
 * @param {{ today?: string | null }} [opts] today: a check-in's day; the days before it are left out, and today starts
 *   30 min from now
 * @returns {string[]} "Mon 14: 06:00–10:00, 12:45–18:00"
 */
export function freeWindowLines(context, weekStart, { today = null } = {}) {
  const meetings = meetingsOf(context, weekStart);
  const now = Date.parse(String(context?.generatedAt ?? ''));
  const out = [];
  for (const [i, name] of DAYS.entries()) {
    const date = addDays(weekStart, i);
    if (today && date < today) continue;
    let from = FROM;
    if (date === today && Number.isFinite(now)) {
      const tz = (context?.where ?? []).find((/** @type {any} */ d) => d?.date === date)?.tz ?? context?.home?.tz ?? HOME_TZ;
      const t = wallOf(now, tz).time;
      from = Math.max(FROM, Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) + 35);
    }
    const free = [];
    for (const m of [...meetings.filter((x) => x.day === date).sort((a, b) => a.start - b.start), { start: TO, end: TO }]) {
      const to = Math.min(m.start, TO);
      if (to - from >= MIN) free.push(`${hhmm(from)}–${hhmm(to)}`);
      from = Math.max(from, m.end);
    }
    out.push(`${name} ${Number(date.slice(8))}: ${free.join(', ') || 'none'}`);
  }
  return out;
}

/**
 * The health section without the day table, the labs and the DEXA scans: the lines up to the first blank one.
 * @param {string} section
 */
const shortHealth = (section) => section.split(/\n\s*\n/)[0];

/**
 * The profile for a week plan.
 * @param {string} md the whole profile
 * @param {any} context its JSON
 * @param {string} weekStart
 * @param {{ today?: string | null }} [opts]
 */
export function plannerBrief(md, context, weekStart, opts = {}) {
  const sections = md.split(/\n(?=## )/).filter((s) => !DROP.test(s)).map((s) => (s.startsWith('## Health') ? shortHealth(s) : s).trimEnd());
  const notes = context?.liftSessions?.notes ?? [];
  return [
    ...sections,
    `## Free windows (06:00–21:00, around his meetings)\n${freeWindowLines(context, weekStart, opts).map((l) => `- ${l}`).join('\n')}`,
    ...(notes.length ? [`## What he wrote in Lift\n${notes.map((/** @type {string} */ n) => `- ${n}`).join('\n')}`] : []),
  ].join('\n\n');
}

/** Whether the week needs the travel rules: a day away, a flight, jet lag, or days he marked as travel. @param {any} context @param {any} request */
export function travels(context, request) {
  return (request?.away ?? []).length > 0 || (context?.where ?? []).some((/** @type {any} */ d) => d && (!d.home || d.travel || Math.abs(Number(d.lagH ?? 0)) >= 4));
}

/** @type {Record<string, { icon: string, words: string }>} */
const SPORT = {
  Run: { icon: '🏃', words: 'Run' }, Ride: { icon: '🚴', words: 'Ride' }, VirtualRide: { icon: '🚴', words: 'Zwift ride' }, Swim: { icon: '🏊', words: 'Swim' }, Hike: { icon: '🥾', words: 'Hike' },
};

/**
 * What he did this week, for a check-in: the plan's `completed` list (the rules count its lifts, runs and physio). From
 * Strava, with the session's name from Lift for a lift, and the Lift sessions Strava doesn't have.
 * @param {any} context @param {string} weekStart @param {string} today
 * @returns {{ day: string, session: string, detail: string, tss: number, note: string }[]}
 */
export function doneThisWeek(context, weekStart, today) {
  const inWeek = (/** @type {string} */ d) => d >= weekStart && d <= today;
  /** @type {{ day: string, title: string }[]} */
  const lifts = (context?.liftSessions?.logged ?? []).filter((/** @type {any} */ s) => inWeek(String(s?.day)));
  const liftName = (/** @type {string} */ title) => (/physio/i.test(title) ? `🩹 ${title.replace(/^🩹\s*/u, '')}` : `🏋️ ${title.replace(/^🏋️?\s*/u, '')}`);
  const left = [...lifts];
  const out = (context?.recentActivities ?? []).filter((/** @type {any} */ a) => inWeek(String(a?.date))).map((/** @type {any} */ a) => {
    let session = `${SPORT[a.type]?.icon ?? '•'} ${SPORT[a.type]?.words ?? a.type}${a.km ? ` ${a.km} km` : ''}`;
    if (a.type === 'WeightTraining') {
      const at = left.findIndex((l) => l.day === a.date);
      session = liftName(at >= 0 ? left.splice(at, 1)[0].title : String(a.name ?? 'Lift'));
    }
    return { day: a.date, session, detail: `${a.minutes} min${a.avgHr ? `, HR ${a.avgHr}` : ''}`, tss: Number(a.tss) || 0, note: 'Completed' };
  });
  out.push(...left.map((l) => ({ day: l.day, session: liftName(l.title), detail: 'Logged in Lift', tss: 0, note: 'Completed' })));
  return out.sort((/** @type {{ day: string }} */ a, /** @type {{ day: string }} */ b) => a.day.localeCompare(b.day));
}
