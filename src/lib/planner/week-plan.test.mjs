import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkPlan } from '../plan/proposal.mjs';
import { expandRoutines } from './routines.mjs';
import { applyWeek, weekSoFar, weekText } from './week-plan.mjs';

const MON = '2026-12-14';
const WEEK = {
  notes: ['Form −15'], decisions: [{ title: 'One hard day', why: 'form', tradeoff: 'less VO2' }],
  days: [
    { day: 'Mon', at: '06:45', do: [{ s: 'run-easy', min: 25, why: 'to the gym' }, { s: 'heavy-barbell', min: 65, why: 'first lift', note: 'RPE 7' }] },
    { day: 'Tue', rest: 'Meetings' },
    { day: 'Wed', at: '7:30', do: [{ s: 'run-vo2-b', min: 55, level: 1, why: 'next in order' }] },
    { day: 'Thu', at: '07:30', do: [{ s: 'ride-easy', min: 60, reps: 6, indoor: true, why: 'easy' }, { s: 'physio-a', min: 20, why: 'after the ride' }] },
  ],
  headline: 'H', watch: [],
};

test('writes the titles, types and back-to-back times of each day, as a plan that imports', () => {
  const { plan, problems } = applyWeek(null, WEEK, MON);
  assert.deepEqual(problems, []);
  assert.deepEqual(plan.events.map((e) => [e.start.slice(5, 16), e.end.slice(11, 16), e.title ?? e.routine, e.workoutType ?? null]), [
    ['12-14T06:45', '07:10', '🏃 Easy run', 'run-easy'],
    ['12-14T07:10', '08:15', '🏋️ Heavy barbell', 'strength-heavy'],
    ['12-16T07:30', '08:25', plan.events[2].title, 'run-vo2-b'],
    ['12-17T07:30', '08:30', plan.events[3].title, 'ride-z2'],
    ['12-17T08:30', '08:50', 'physio-a', null],
  ]);
  assert.match(plan.events[2].title, /VO2 B/);
  assert.match(plan.events[3].title, /Zwift.*6 sprints/);
  assert.deepEqual(plan.events[2].workout, { bank: 'vo2-b', level: 1 });
  assert.equal(plan.events[1].liftTemplate, 'Heavy barbell');
  assert.equal(plan.events[1].description, 'RPE 7');
  assert.deepEqual(plan.rest, [{ day: '2026-12-15', reason: 'Meetings' }]);
  assert.deepEqual(plan.review.reasoning, ['Form −15']);
  assert.deepEqual(checkPlan(expandRoutines(plan).plan, MON).errors, []);
});

test('a fix replaces only the days it sends and keeps the rest, with Paolo\'s own edits and the review', () => {
  const base = applyWeek(null, WEEK, MON).plan;
  base.events[2].start = '2026-12-16T12:00:00';
  base.events[2].end = '2026-12-16T12:55:00';
  const { plan, problems } = applyWeek(base, { days: [{ day: 'Mon', rest: 'Tired' }, { day: 'Tue', at: '08:00', do: [{ s: 'upper', min: 60, why: 'w' }] }], headline: 'Monday is rest' }, MON);
  assert.deepEqual(problems, []);
  assert.deepEqual(plan.events.map((e) => e.start.slice(8, 16)), ['15T08:00', '16T12:00', '17T07:30', '17T08:30']);
  assert.deepEqual(plan.rest, [{ day: '2026-12-14', reason: 'Tired' }]);
  assert.equal(plan.review.headline, 'Monday is rest');
  assert.deepEqual(plan.review.reasoning, ['Form −15']);
});

test('names what is wrong for Claude to fix', () => {
  const problems = (days) => applyWeek(null, { days }, MON).problems.join(' ');
  assert.match(problems([]), /empty/);
  assert.match(problems('x'), /empty/);
  assert.match(problems([{ day: 'Mon', at: '07:00', do: [{ s: 'crossfit', min: 30 }] }]), /"crossfit" is not a session/);
  assert.match(problems([{ day: 'Mon', at: '07:00', do: [{ s: 'constructor', min: 30 }] }]), /not a session/);
  assert.match(problems([{ day: 'Mon', do: [{ s: 'upper', min: 60 }] }]), /needs "at"/);
  assert.match(problems([{ day: 'Mon', at: '07:00', do: [{ s: 'upper' }] }]), /needs "min"/);
  assert.match(problems([{ day: 'Mon', at: '23:30', do: [{ s: 'upper', min: 60 }] }]), /after midnight/);
  assert.match(problems([{ day: 'Mon' }]), /"do" or "rest"/);
  // A change that changes no day is not a change, and a call whose markup leaked into a field is not read at all.
  const base = applyWeek(null, WEEK, MON).plan;
  assert.match(applyWeek(base, { headline: 'x' }, MON).problems.join(), /send the days that change/);
  const leaked = applyWeek(base, { headline: 'Friday</headline>\n<parameter name="days">[]', days: WEEK.days }, MON);
  assert.equal(leaked.plan, base);
  assert.match(leaked.problems.join(), /markup/);
  assert.deepEqual(applyWeek(base, { days: [{ day: 'Mon', rest: 'HRV <60 ms' }] }, MON).problems, []);
});

test('a floor week says so, so the hours rule lets it pass', () => {
  assert.deepEqual(applyWeek(null, { ...WEEK, floor: 'slept badly' }, MON).plan.context, ['Floor week: slept badly']);
});

test('the week so far holds back the session still being written', () => {
  const at = (snapshot) => weekSoFar(null, snapshot, MON);
  assert.deepEqual(at({ notes: ['Form'] }).review.reasoning, ['Form']);
  assert.equal(at({ notes: ['Form'], days: [{ day: 'Mon', at: '06:45', do: [{ s: 'run-e' }] }] }).events.length, 0);
  assert.equal(at({ days: [{ day: 'Mon', at: '06:45', do: [WEEK.days[0].do[0], { s: 'heavy-barbell', min: 6 }] }] }).events.length, 1);
  assert.equal(at({ days: WEEK.days.slice(0, 3) }).events.length, 2);
  assert.equal(at(WEEK).events.length, 5);
});

test('a change shows the other days of the old plan from the start', () => {
  const base = applyWeek(null, WEEK, MON).plan;
  assert.equal(weekSoFar(base, { notes: ['x'] }, MON).events.length, 5);
});

test('weekText gives a plan back in the names Claude writes', () => {
  const lines = weekText(applyWeek(null, WEEK, MON).plan, MON).split('\n');
  assert.equal(lines[0], 'Mon at 06:45: run-easy 25 min (to the gym) + heavy-barbell 65 min (first lift)');
  assert.equal(lines[1], 'Tue: rest');
  assert.equal(lines[2], 'Wed at 07:30: run-vo2-b 55 min [level 1] (next in order)');
  assert.equal(lines[3], 'Thu at 07:30: ride-easy 60 min [reps 6, indoor] (easy) + physio-a 20 min (after the ride)');
});

test('a change keeps the days Paolo arranged, with their times, until Claude writes one again', () => {
  const base = {
    placedDays: ['2026-12-14', '2026-12-15'],
    events: [
      { title: '🏃 Easy run', start: '2026-12-14T07:20:00', end: '2026-12-14T07:50:00' },
      { title: '🏋️ Upper', start: '2026-12-14T17:00:00', end: '2026-12-14T18:00:00' },
    ],
  };
  const { plan } = applyWeek(base, { days: [{ day: 'Tue', at: '07:00', do: [{ s: 'run-easy', min: 40, why: 'x' }] }] }, '2026-12-14');
  assert.deepEqual(plan.placedDays, ['2026-12-14']);
  assert.deepEqual(plan.events.map((e) => e.start), ['2026-12-14T07:20:00', '2026-12-14T17:00:00', '2026-12-15T07:00:00']);
  assert.ok(!('placedDays' in applyWeek(null, { placedDays: ['2026-12-14'], days: [] }, '2026-12-14').plan));
});
