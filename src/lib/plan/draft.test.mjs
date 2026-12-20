import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffPlans, editPlan, gaveUp, lengthOf } from './draft.mjs';
import { rowsFromPlan } from './import.mjs';

const plan = {
  weekStart: '2026-11-02',
  events: [
    { title: 'Threshold A', start: '2026-11-04T08:15:00', end: '2026-11-04T09:30:00', tss: 80 },
    { title: 'Easy run', start: '2026-11-06T17:00:00', end: '2026-11-06T17:40:00' },
    { title: 'Long run', start: '2026-11-07T09:00:00', end: '2026-11-07T10:25:00' },
  ],
};

test('move keeps the length and the other sessions', () => {
  const r = editPlan(plan, { kind: 'move', index: 0, date: '2026-11-05', time: '17:00' });
  assert.ok('plan' in r);
  assert.equal(r.plan.events[0].start, '2026-11-05T17:00:00');
  assert.equal(r.plan.events[0].end, '2026-11-05T18:15:00');
  assert.equal(r.plan.events[1], plan.events[1]);
  assert.equal(plan.events[0].start, '2026-11-04T08:15:00', 'the input is not changed');
});

test('move refuses a day outside the week and a time past midnight', () => {
  assert.ok('error' in editPlan(plan, { kind: 'move', index: 0, date: '2026-11-09', time: '08:00' }));
  assert.ok('error' in editPlan(plan, { kind: 'move', index: 0, date: '2026-11-05', time: '23:00' }));
  assert.ok('error' in editPlan(plan, { kind: 'move', index: 7, date: '2026-11-05', time: '08:00' }));
});

test('length changes the end and scales the TSS', () => {
  const r = editPlan(plan, { kind: 'length', index: 0, minutes: 60 });
  assert.ok('plan' in r);
  assert.equal(r.plan.events[0].end, '2026-11-04T09:15:00');
  assert.equal(r.plan.events[0].tss, 64);
  assert.equal(lengthOf(r.plan.events[0]), 60);
});

test('remove drops the session', () => {
  const r = editPlan(plan, { kind: 'remove', index: 1 });
  assert.ok('plan' in r);
  assert.deepEqual(r.plan.events.map((e) => e.title), ['Threshold A', 'Long run']);
});

test('diff names removed, longer and moved sessions, and what was given up', () => {
  const b = {
    weekStart: '2026-11-02',
    events: [
      { title: 'Threshold A', start: '2026-11-05T08:15:00', end: '2026-11-05T09:30:00' },
      { title: 'Long run', start: '2026-11-07T09:00:00', end: '2026-11-07T10:30:00' },
    ],
  };
  const d = diffPlans(plan, b);
  assert.deepEqual(d.changed, [
    { what: 'Threshold A', how: 'Wed → Thu 08:15' },
    { what: 'Fri Easy run', how: 'removed' },
    { what: 'Sat Long run', how: '1h25 → 1h30' },
  ]);
  assert.equal(d.minutesBefore - d.minutesAfter, 35);
  assert.equal(gaveUp(d), '35 min of the week and Easy run');
  assert.equal(gaveUp(diffPlans(plan, plan)), null);
});

test('a move takes the zone of the day it lands on', () => {
  const plan = { weekStart: '2026-11-09', events: [{ title: 'Run', start: '2026-11-11T06:30:00', end: '2026-11-11T07:25:00', timeZone: 'America/New_York' }] };
  const zurich = editPlan(plan, { kind: 'move', index: 0, date: '2026-11-14', time: '09:30', timeZone: 'Europe/Zurich' });
  assert.equal(zurich.plan.events[0].timeZone, 'Europe/Zurich');
  const home = editPlan(plan, { kind: 'move', index: 0, date: '2026-11-09', time: '06:30', timeZone: 'America/Los_Angeles' });
  assert.equal('timeZone' in home.plan.events[0], false);
  const kept = editPlan(plan, { kind: 'move', index: 0, date: '2026-11-12', time: '07:00' });
  assert.equal(kept.plan.events[0].timeZone, 'America/New_York');
});

// Paolo, 13 Dec 2026: dragged sessions went back to the day's block on the next read.
test('a moved session stays where he dropped it, and the rest of both days stays where the screen showed it', () => {
  const times = (p) => rowsFromPlan(p).map((r) => `${r.date} ${r.startTime}`);
  const week = {
    weekStart: '2026-12-14',
    events: [
      { title: 'Easy run', workoutType: 'run-easy', start: '2026-12-14T07:00:00', end: '2026-12-14T07:20:00' },
      { title: 'Heavy barbell', workoutType: 'strength-heavy', start: '2026-12-14T14:00:00', end: '2026-12-14T15:05:00' },
      { title: 'Zwift easy', workoutType: 'ride-z2', start: '2026-12-17T07:45:00', end: '2026-12-17T08:15:00' },
      { title: 'Upper', workoutType: 'strength-dumbbell', start: '2026-12-17T12:00:00', end: '2026-12-17T13:00:00' },
    ],
  };
  assert.deepEqual(times(week), ['2026-12-14 07:00', '2026-12-14 07:20', '2026-12-17 07:45', '2026-12-17 08:15']);
  // Same day, hours later.
  const later = editPlan(week, { kind: 'move', index: 1, date: '2026-12-14', time: '17:00' }).plan;
  assert.deepEqual(times(later), ['2026-12-14 07:00', '2026-12-14 17:00', '2026-12-17 07:45', '2026-12-17 08:15']);
  // The run moves: the lift stays at 7:20, where the screen showed it, not at its 14:00 in the plan.
  const run = editPlan(week, { kind: 'move', index: 0, date: '2026-12-14', time: '06:00' }).plan;
  assert.deepEqual(times(run).slice(0, 2), ['2026-12-14 06:00', '2026-12-14 07:20']);
  // Onto another day, then a second move.
  const across = editPlan(later, { kind: 'move', index: 1, date: '2026-12-17', time: '18:00' }).plan;
  assert.deepEqual(times(across), ['2026-12-14 07:00', '2026-12-17 18:00', '2026-12-17 07:45', '2026-12-17 08:15']);
  assert.deepEqual(across.placedDays, ['2026-12-14', '2026-12-17']);
});
