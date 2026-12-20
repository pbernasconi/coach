import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doneThisWeek, freeWindowLines, plannerBrief, travels } from './brief.mjs';

const MON = '2026-12-14';
const context = {
  generatedAt: '2026-12-16T18:00:00Z', // Wednesday 10:00 in San Francisco
  home: { tz: 'America/Los_Angeles' },
  calendarByWeek: [{ weekStart: MON, events: [
    { summary: 'A', start: '2026-12-14T18:00:00Z', end: '2026-12-14T19:00:00Z', tz: 'America/Los_Angeles' },
    { summary: 'B', start: '2026-12-14T19:15:00Z', end: '2026-12-14T20:00:00Z', tz: 'America/Los_Angeles' },
    { summary: 'Flight', start: '2026-12-18T06:40:00Z', end: '2026-12-18T22:00:00Z', tz: 'America/Los_Angeles' },
  ] }],
  liftSessions: { notes: ['2026-12-01 Heavy barbell · Squat: heavy'], logged: [{ day: '2026-12-14', title: 'Heavy barbell' }, { day: '2026-12-15', title: 'Physio A: Achilles & calf' }] },
  recentActivities: [
    { date: '2026-12-15', type: 'Run', name: 'Morning', minutes: 40, km: 7.2, avgHr: 140, tss: 40 },
    { date: '2026-12-14', type: 'WeightTraining', name: 'Afternoon', minutes: 62, tss: 25 },
    { date: '2026-12-13', type: 'Ride', name: 'Last week', minutes: 240, km: 90, tss: 200 },
  ],
};

test('free windows are the gaps of 40 min or more between his meetings', () => {
  const w = freeWindowLines(context, MON);
  assert.equal(w.length, 7);
  assert.equal(w[0], 'Mon 14: 06:00–10:00, 12:00–21:00');
  assert.equal(w[3], 'Thu 17: 06:00–21:00');
});

test('a check-in gets the days from today, and today from 35 min on', () => {
  const w = freeWindowLines(context, MON, { today: '2026-12-16' });
  assert.equal(w.length, 5);
  assert.equal(w[0], 'Wed 16: 10:35–21:00');
});

test('the brief drops what does not change a week and keeps his own words', () => {
  const md = '# Athlete Profile\n\n## Physiology\n- FTP\n\n## Health (x)\n- HRV 98\n\n| Day |\n- **Labs**: 121\n\n## Training Profile (last 90 days)\n- avg\n\n## Goals: milestones\n- 1:45\n\n## Lift templates (x)\n- squat\n\n## Lift sessions (x)\n- sets\n\n## Inferred Goals (x)\n- y';
  const b = plannerBrief(md, context, MON);
  for (const kept of ['## Physiology', 'HRV 98', '## Goals: milestones', '## Free windows', 'Squat: heavy']) assert.ok(b.includes(kept), kept);
  for (const gone of ['Labs', '| Day |', 'Training Profile', 'Lift templates', 'Lift sessions', 'Inferred']) assert.ok(!b.includes(gone), gone);
});

test('what he did this week counts his lifts, runs and physio', () => {
  const done = doneThisWeek(context, MON, '2026-12-16');
  assert.deepEqual(done.map((d) => `${d.day} ${d.session}`), ['2026-12-14 🏋️ Heavy barbell', '2026-12-15 🏃 Run 7.2 km', '2026-12-15 🩹 Physio A: Achilles & calf']);
});

test('the travel rules go with a day away, a flight, jet lag or an answer', () => {
  const home = { home: true, travel: false, lagH: 0 };
  assert.equal(travels({ where: [home] }, { away: [] }), false);
  assert.equal(travels({ where: [home] }, { away: ['2026-12-16'] }), true);
  assert.equal(travels({ where: [home, { ...home, lagH: 5 }] }, {}), true);
  assert.equal(travels({ where: [{ ...home, home: false }] }, {}), true);
});
