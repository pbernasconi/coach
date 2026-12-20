import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkProposal, checkRules, meetingsOf, sessionsFromPlan, sessionsFromRows, todayOf } from './rules.mjs';

// Week of Mon 2026-11-02 (block week 3, a full week).
const W = '2026-11-02';
// Runs and rides name a bank workout (R10), as the planner writes them.
const ev = (day, from, to, title, over = {}) => ({
  title, start: `${day}T${from}:00`, end: `${day}T${to}:00`,
  ...(/^(run|ride)-/.test(over.workoutType ?? '') ? { workout: { bank: 'easy', level: 0 } } : {}), ...over,
});
const heavy = (day, from = '07:30', to = '08:30') => ev(day, from, to, '🏋️ Heavy barbell', { workoutType: 'strength-heavy', liftTemplate: 'Heavy barbell' });
const upper = (day, from = '08:00', to = '08:45') => ev(day, from, to, '🏋️ Upper (dumbbells)', { workoutType: 'strength-dumbbell', liftTemplate: 'Upper (dumbbells)' });
const easyRun = (day, from = '07:00', to = '07:20') => ev(day, from, to, '🏃 Easy run to the gym', { workoutType: 'run-easy' });
const threshold = (day) => ev(day, '07:00', '08:15', '🚴 Threshold A', { workoutType: 'ride-threshold-a' });
const vo2Run = (day) => ev(day, '07:00', '08:00', '🏃 VO2 A', { workoutType: 'run-vo2-a' });
const longRun = (day, mins = '09:40') => ev(day, '08:00', mins, '🏃 Long run', { workoutType: 'run-long' });
const longRide = (day) => ev(day, '08:00', '11:00', '🚴 Long ride', { workoutType: 'ride-long' });
const physio = (day, from, to, which = 'A — Achilles & calf') => ev(day, from, to, `🩹 Physio ${which}`, { workoutType: 'strength-home' });

/** A good full week: lifts Tue and Thu stacked after easy runs, quality Mon/Wed, long ride Sat with Physio B
 * straight after, long run Sun, Physio A after Monday's ride. */
const good = () => ({
  weekStart: W,
  events: [
    threshold('2026-11-02'),
    easyRun('2026-11-03', '07:10', '07:30'), heavy('2026-11-03', '07:40', '08:40'),
    vo2Run('2026-11-04'),
    ev('2026-11-05', '07:00', '07:30', '🚴 Zwift easy', { workoutType: 'ride-z2' }), upper('2026-11-05', '07:30', '08:30'),
    physio('2026-11-02', '08:15', '08:35'), physio('2026-11-07', '11:00', '11:25', 'B — Knee & hip'),
    longRide('2026-11-07'),
    longRun('2026-11-08'),
  ],
  rest: [{ day: '2026-11-06', reason: 'Rest' }],
});
const ids = (issues) => issues.map((i) => `${i.id}:${i.level}`);

test('a good week passes every rule', () => {
  const r = checkProposal(good(), { weekStart: W, request: { kind: 'weekly', hours: 10, gym: 2, daysOff: ['2026-11-06'] } });
  assert.deepEqual(r.issues, []);
  assert.equal(r.fails, 0);
});

test('R1: two sessions hours apart on one day fail; a 10-minute walk to the gym is one block', () => {
  const plan = good();
  plan.events[2] = heavy('2026-11-03', '17:30', '18:30');
  const r = checkProposal(plan, { weekStart: W });
  assert.deepEqual(ids(r.issues), ['R1:fail']);
  assert.match(r.issues[0].message, /10 h after/);
  assert.equal(r.issues[0].day, '2026-11-03');
  // 10 minutes between the run and the lift is fine.
  assert.deepEqual(checkProposal(good(), { weekStart: W }).issues, []);
});

test('R2: a run after a lift fails, even stacked straight after it', () => {
  const plan = good();
  plan.events[1] = easyRun('2026-11-03', '08:40', '09:00');
  assert.ok(ids(checkProposal(plan, { weekStart: W }).issues).includes('R2:fail'));
});

test('R3: a heavy lift on a quality day fails; the dumbbell lift on one is fine', () => {
  const plan = good();
  plan.events.push(heavy('2026-11-02', '08:15', '09:15'));
  plan.events.splice(1, 2); // Tuesday's run and heavy lift move to Monday
  const r = checkProposal(plan, { weekStart: W });
  assert.ok(ids(r.issues).includes('R3:fail'), ids(r.issues).join());
  const ok = good();
  ok.events.push(upper('2026-11-02', '08:15', '09:00'));
  assert.ok(!ids(checkProposal(ok, { weekStart: W }).issues).includes('R3:fail'));
});

test('R4: no lift fails, one lift warns, back-to-back lifts fail, a home mini session is not a lift', () => {
  const none = good();
  none.events = none.events.filter((e) => !e.liftTemplate);
  none.events.push(ev('2026-11-05', '18:00', '18:15', '💪 Arm finisher', { workoutType: 'strength-home' }));
  assert.ok(ids(checkProposal(none, { weekStart: W }).issues).includes('R4:fail'));
  const one = good();
  one.events = one.events.filter((e) => e.liftTemplate !== 'Upper (dumbbells)');
  assert.ok(ids(checkProposal(one, { weekStart: W }).issues).includes('R4:warn'));
  // A floor week: one lift is the plan.
  assert.ok(!ids(checkProposal({ ...one, title: 'Floor week: Lisbon' }, { weekStart: W }).issues).includes('R4:warn'));
  const b2b = good();
  b2b.events.push(upper('2026-11-04', '08:00', '08:45'));
  assert.ok(ids(checkProposal(b2b, { weekStart: W }).issues).includes('R4:fail'));
  // He asked for 1: one lift is what he wanted.
  assert.ok(!ids(checkProposal(one, { weekStart: W, request: { gym: 1 } }).issues).some((i) => i.startsWith('R4')));
});

test('R4: never miss twice puts the first lift on Monday or Tuesday', () => {
  const plan = good();
  plan.events.splice(1, 2);
  const context = { consistency: { lifts: { liftFirst: true, daysSince: 8 } } };
  const r = checkProposal(plan, { weekStart: W, context });
  assert.ok(r.issues.some((i) => i.id === 'R4' && /Never miss twice/.test(i.message)));
  assert.ok(!checkProposal(good(), { weekStart: W, context }).issues.some((i) => /Never miss twice/.test(i.message)));
});

test('R5: two hard days in a row fail; easy strides are not hard', () => {
  const plan = good();
  plan.events.push(vo2Run('2026-11-03'));
  plan.events.splice(1, 2);
  assert.ok(ids(checkProposal(plan, { weekStart: W }).issues).includes('R5:fail'));
  const strides = good();
  strides.events[1] = easyRun('2026-11-03', '07:10', '07:30');
  strides.events[1].intensity = 'Easy with 6 × 20 s strides (intervals)';
  assert.ok(!ids(checkProposal(strides, { weekStart: W }).issues).includes('R5:fail'));
});

test('R6: no long run fails; 75–89 min warns on a full week and passes on a floor week', () => {
  const none = good();
  none.events = none.events.filter((e) => e.workoutType !== 'run-long');
  assert.ok(ids(checkProposal(none, { weekStart: W }).issues).includes('R6:fail'));
  const short = good();
  short.events[short.events.length - 1] = ev('2026-11-08', '08:00', '09:20', '🏃 Steady run', { workoutType: 'run-easy' });
  assert.ok(ids(checkProposal(short, { weekStart: W }).issues).includes('R6:warn'));
  assert.ok(!ids(checkProposal({ ...short, context: ['Floor week: travel'] }, { weekStart: W }).issues).includes('R6:warn'));
  // A check-in whose long run is already done.
  const done = { ...none, completed: [{ day: '2026-11-02', session: '🏃 Run 18 km', tss: 120 }] };
  assert.ok(!ids(checkProposal(done, { weekStart: W }).issues).includes('R6:fail'));
});

test('R7: a session on a day off fails; one on top of a meeting warns; Coach events and all-day events are ignored', () => {
  const r = checkProposal(good(), { weekStart: W, request: { daysOff: ['2026-11-07'] } });
  assert.ok(ids(r.issues).includes('R7:fail'));
  assert.ok(ids(checkProposal(good(), { weekStart: W, request: { sick: ['2026-11-07'] } }).issues).includes('R7:fail'));
  const busy = checkProposal(good(), { weekStart: W, request: { busy: ['2026-11-07'] } });
  assert.ok(ids(busy.issues).includes('R7:warn'), 'a long session on a busy day warns');
  const context = {
    calendarByWeek: [{
      weekStart: W,
      events: [
        // 07:00–08:00 PST on Wed 4 Nov (UTC−8): on top of the VO2 run.
        { summary: 'Call', start: '2026-11-04T15:00:00.000Z', end: '2026-11-04T16:00:00.000Z', allDay: false, tz: 'America/Los_Angeles' },
        { summary: 'Threshold A', start: '2026-11-02T15:00:00.000Z', end: '2026-11-02T16:15:00.000Z', allDay: false, coach: true },
        { summary: 'Mom visiting', start: '2026-11-05T00:00:00.000Z', end: '2026-11-06T00:00:00.000Z', allDay: true },
      ],
    }],
  };
  assert.deepEqual(meetingsOf(context, W), [{ day: '2026-11-04', start: 420, end: 480 }]);
  const m = checkProposal(good(), { weekStart: W, context });
  assert.deepEqual(ids(m.issues), ['R7:warn']);
  assert.equal(m.issues[0].day, '2026-11-04');
});

test('R7: a holiday hold (Thanksgiving – no calls) allows one short easy session, no lift or hard session', () => {
  const ctx = (start, end) => ({ calendarByWeek: [{ weekStart: W, events: [{ summary: 'Thanksgiving – no calls', start, end, allDay: true }] }] });
  const plan = good();
  const days = new Set(plan.events.map((e) => e.start.slice(0, 10)));
  // Every day of good() that has a lift or a hard session fails when it is a holiday.
  for (const day of days) {
    const next = new Date(`${day}T00:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
    const r = checkProposal(plan, { weekStart: W, context: ctx(`${day}T00:00:00.000Z`, next.toISOString()) });
    const heavy = plan.events.some((e) => e.start.startsWith(day) && /lift|barbell|threshold|vo2|tempo|interval/i.test(`${e.title} ${e.workoutType ?? ''}`));
    if (heavy) assert.ok(r.issues.some((i) => i.id === 'R7' && i.level === 'fail' && i.day === day), day);
  }
  // A two-day hold covers both days (the end is the day after the last one).
  const two = checkProposal(plan, { weekStart: W, context: ctx('2026-11-02T00:00:00.000Z', '2026-11-09T00:00:00.000Z') });
  assert.ok(two.issues.filter((i) => i.id === 'R7').length >= 2);
});

test('R8: over the hours he has fails', () => {
  assert.ok(ids(checkProposal(good(), { weekStart: W, request: { hours: 5 } }).issues).includes('R8:fail'));
});

test('R9: physio twice on a full week, once on a floor week, never on a lift day or back to back', () => {
  const none = good();
  none.events = none.events.filter((e) => !/Physio/.test(e.title));
  const r = checkProposal(none, { weekStart: W });
  assert.deepEqual(ids(r.issues), ['R9:warn']);
  assert.match(r.issues[0].message, /No physio/);
  const one = good();
  one.events = one.events.filter((e) => !/Physio B/.test(e.title));
  assert.deepEqual(ids(checkProposal(one, { weekStart: W }).issues), ['R9:warn']);
  assert.deepEqual(checkProposal({ ...one, title: 'Floor week: travel' }, { weekStart: W }).issues.filter((i) => i.id === 'R9'), []);
  // One already done in a check-in counts.
  assert.deepEqual(checkProposal({ ...one, completed: [{ day: '2026-11-04', session: '🩹 Physio B — Knee & hip' }] }, { weekStart: W }).issues, []);
  const lift = good();
  lift.events.push(physio('2026-11-03', '08:40', '09:00', 'B — Knee & hip'));
  assert.ok(checkProposal(lift, { weekStart: W }).issues.some((i) => i.id === 'R9' && /lift day/.test(i.message)));
  const twice = good();
  twice.events = twice.events.map((e) => (/Physio B/.test(e.title) ? physio('2026-11-03', '06:30', '06:50', 'B — Knee & hip') : e));
  assert.ok(checkProposal(twice, { weekStart: W }).issues.some((i) => /back-to-back/.test(i.message)));
});

test('R17: a check-in never plans a past day', () => {
  const r = checkProposal(good(), { weekStart: W, request: { kind: 'checkin' }, today: '2026-11-04' });
  assert.equal(r.issues.filter((i) => i.id === 'R17').length, 4); // Mon ride and physio, Tue run and lift
  assert.equal(todayOf({ generatedAt: '2026-11-04T05:00:00.000Z', home: { tz: 'America/Los_Angeles' } }), '2026-11-03');
});

test('R17: a check-in never plans today\'s sessions that have already passed on the local clock', () => {
  // 13:52 in Geneva on Mon 2 Nov (12:52 UTC): Monday's 07:00 ride has passed; Tuesday's run has not.
  const context = { generatedAt: '2026-11-02T12:52:00.000Z', home: { tz: 'America/Los_Angeles' } };
  const plan = good();
  for (const e of plan.events) e.timeZone = 'Europe/Zurich';
  const r = checkProposal(plan, { weekStart: W, request: { kind: 'checkin' }, context, today: '2026-11-02' });
  const past = r.issues.filter((i) => i.id === 'R17');
  assert.deepEqual([...new Set(past.map((i) => i.day))], ['2026-11-02']);
  assert.match(past[0].message, /already passed/);
});

test('R12 on a check-in: the days left keep their share of 8 h, and the lifts reach 2 h', () => {
  const short = { weekStart: W, events: [easyRun('2026-11-03', '07:10', '07:40'), heavy('2026-11-03', '07:40', '08:40')] };
  const r = checkProposal(short, { weekStart: W, request: { kind: 'checkin' }, today: '2026-11-02' });
  assert.ok(r.issues.some((i) => i.id === 'R12' && i.level === 'fail' && /days left/.test(i.message)));
  assert.ok(r.issues.some((i) => i.id === 'R12' && /lifting/.test(i.message)));
  // Late in the week it only warns.
  const late = checkProposal({ weekStart: W, events: [longRun('2026-11-08')] }, { weekStart: W, request: { kind: 'checkin' }, today: '2026-11-07' });
  assert.ok(late.issues.filter((i) => i.id === 'R12').every((i) => i.level === 'warn'));
  // A full good week on a Monday check-in passes R12.
  assert.ok(!checkProposal(good(), { weekStart: W, request: { kind: 'checkin' }, today: '2026-11-02' }).issues.some((i) => i.id === 'R12'));
});

test('a week in Coach (training_plan_activities rows) gets the same checks', () => {
  const rows = [
    { scheduled_date: '2026-11-03', start_time: '07:00', end_time: '07:20', duration: 20, title: 'Easy run', activity_type: 'run', workout_type: 'run-easy' },
    { scheduled_date: '2026-11-03', start_time: '17:00', end_time: '18:00', duration: 60, title: 'Heavy barbell', activity_type: 'strength', workout_type: 'strength-heavy', lift_template: 'Heavy barbell' },
    { scheduled_date: '2026-11-06', start_time: null, end_time: null, duration: 0, title: 'Rest day', activity_type: 'rest' },
  ];
  const s = sessionsFromRows(rows);
  assert.equal(s.length, 2);
  const r = checkRules(s, { weekStart: W });
  assert.deepEqual(ids(r).sort(), ['R1:fail', 'R12:fail', 'R12:fail', 'R4:warn', 'R6:fail', 'R9:warn'].sort());
});

test('R12: under 8 h or under 2 h of lifting fails; a floor week, fewer hours asked or a check-in is exempt', () => {
  const short = good();
  short.events = short.events.filter((e) => e.workoutType !== 'ride-long');
  const r = checkProposal(short, { weekStart: W }).issues.filter((i) => i.id === 'R12');
  assert.deepEqual(ids(r), ['R12:fail']);
  assert.match(r[0].message, /7\.5 h of training/);
  const thin = good();
  thin.events = thin.events.map((e) => (e.liftTemplate === 'Upper (dumbbells)' ? upper('2026-11-05', '07:30', '08:10') : e));
  const lift = checkProposal(thin, { weekStart: W }).issues.filter((i) => i.id === 'R12');
  assert.deepEqual(ids(lift), ['R12:fail']);
  assert.match(lift[0].message, /1\.7 h of lifting/);
  assert.ok(!ids(checkProposal({ ...short, title: 'Floor week' }, { weekStart: W }).issues).includes('R12:fail'));
  assert.ok(!ids(checkProposal(short, { weekStart: W, request: { hours: 6 } }).issues).includes('R12:fail'));
  assert.ok(!ids(checkProposal(short, { weekStart: W, request: { kind: 'checkin' } }).issues).includes('R12:fail'));
  const big = good();
  big.events.push(ev('2026-11-06', '07:00', '08:30', '🚴 Zwift Z2', { workoutType: 'ride-z2' }));
  assert.deepEqual(ids(checkProposal(big, { weekStart: W }).issues.filter((i) => i.id === 'R12')), ['R12:warn']);
});

test('R13: with the body clock 4 h+ behind, a hard session fails and an early one warns; midday is fine', () => {
  const where = [...Array(7)].map((_, i) => ({ date: `2026-11-0${2 + i}`, tz: 'America/Los_Angeles', short: 'SF', home: true, lagH: 0 }));
  where[0] = { ...where[0], lagH: 6 };
  where[1] = { ...where[1], lagH: 5 };
  const ctx = { where };
  const r = checkProposal(good(), { weekStart: W, context: ctx }).issues.filter((i) => i.id === 'R13');
  // Monday's threshold ride (hard) and 08:15 physio (early), and Tuesday's 07:10 easy run and 07:40 lift (early).
  assert.deepEqual(r.map((i) => `${i.level}:${i.day}`).sort(), ['fail:2026-11-02', 'warn:2026-11-02', 'warn:2026-11-03', 'warn:2026-11-03']);
  assert.match(r[0].message, /about 6 h behind/);
  const noon = good();
  noon.events = noon.events.filter((e) => !String(e.start).startsWith('2026-11-02') && !String(e.start).startsWith('2026-11-03'));
  noon.events.push(easyRun('2026-11-03', '12:00', '12:40'));
  assert.deepEqual(checkProposal(noon, { weekStart: W, context: ctx }).issues.filter((i) => i.id === 'R13'), []);
});

test('R14: away from home, a run before sunrise or after dark warns', () => {
  const where = [...Array(7)].map((_, i) => ({ date: `2026-11-0${2 + i}`, tz: 'Europe/Zurich', short: 'Zurich', home: false, lagH: 0 }));
  const weather = where.map((d) => ({ date: d.date, sunrise: '07:25', sunset: '16:52' }));
  const tz = (e) => ({ ...e, timeZone: 'Europe/Zurich' });
  const plan = { ...good(), events: good().events.map(tz) };
  const r = checkProposal(plan, { weekStart: W, context: { where, weather } }).issues.filter((i) => i.id === 'R14');
  // The 07:00 VO2 run (Wed) and the 07:10 easy run (Tue) start in the dark; the 08:00 long run is fine.
  assert.deepEqual(r.map((i) => i.day).sort(), ['2026-11-03', '2026-11-04']);
  assert.match(r[0].message, /before sunrise \(07:25\)/);
  const home = where.map((d) => ({ ...d, tz: 'America/Los_Angeles', home: true }));
  assert.deepEqual(checkProposal(good(), { weekStart: W, context: { where: home, weather } }).issues.filter((i) => i.id === 'R14'), []);
});

test('sessions keep the plan as written, before the import stacks the day', () => {
  const s = sessionsFromPlan({ events: [heavy('2026-11-03', '17:30', '18:30'), { title: 'Rest day', start: '2026-11-06' }] });
  assert.deepEqual(s.map((x) => [x.start, x.end, x.minutes]), [[1050, 1110, 60]]);
});

test('R10: a run or ride without a bank workout or steps fails; with either it passes', () => {
  const ride = ev('2026-11-06', '11:45', '12:30', '🚴 Easy Zwift ride + sprints', { workoutType: 'ride-z2', workout: undefined, description: 'Z2 spin, then 6 × 6–8 s sprints.' });
  const plan = { ...good(), rest: [], events: [...good().events, ride] };
  const r10 = checkProposal(plan, { weekStart: W }).issues.filter((i) => i.id === 'R10');
  assert.equal(r10.length, 1);
  assert.equal(r10[0].level, 'fail');
  assert.equal(r10[0].day, '2026-11-06');
  assert.match(r10[0].message, /"bank": "easy"/);
  const fixed = { ...plan, events: [...good().events, { ...ride, workout: { bank: 'easy', level: 0, reps: 6 } }] };
  assert.deepEqual(checkProposal(fixed, { weekStart: W }).issues.filter((i) => i.id === 'R10'), []);
  // Strength, physio and walks need no workout.
  const lift = { ...good(), events: [heavy('2026-11-03'), ev('2026-11-04', '12:00', '12:30', '🚶 Walk', { workoutType: 'walk' })] };
  assert.deepEqual(checkProposal(lift, { weekStart: W }).issues.filter((i) => i.id === 'R10'), []);
});

test('R11: sessions on the clock of where he is, never on a flight or just off one', () => {
  const where = [
    { date: '2026-11-12', tz: 'America/New_York', short: 'NYC', label: 'New York, US' },
    { date: '2026-11-13', tz: 'Europe/Zurich', short: 'Zürich', label: 'Zürich, CH' },
  ];
  const context = {
    home: { tz: 'America/Los_Angeles' },
    where,
    calendarByWeek: [{ weekStart: '2026-11-09', events: [{ summary: 'Flight to Geneva (UA 956)', start: '2026-11-12T22:35:00Z', end: '2026-11-13T06:25:00Z', allDay: false }] }],
  };
  const issues = (events) => checkRules(sessionsFromPlan({ events }), { weekStart: '2026-11-09', context }).filter((i) => i.id === 'R11');
  // 07:00 in New York on Thursday, 17:30 in Zurich on Friday: fine.
  assert.deepEqual(issues([
    { title: '🏃 Easy run', start: '2026-11-12T07:00:00', end: '2026-11-12T07:45:00', timeZone: 'America/New_York', workoutType: 'run-easy' },
    { title: '🩹 Physio A', start: '2026-11-13T17:30:00', end: '2026-11-13T18:00:00', timeZone: 'Europe/Zurich' },
  ]), []);
  // On the San Francisco clock on a Zurich day: sent back.
  assert.equal(issues([{ title: '🏃 Run', start: '2026-11-13T17:30:00', end: '2026-11-13T18:00:00', workoutType: 'run-easy' }])[0].level, 'fail');
  // Friday 07:00 in Zurich is 06:00 UTC: still on the plane.
  assert.match(issues([{ title: '🏃 Run', start: '2026-11-13T07:00:00', end: '2026-11-13T07:30:00', timeZone: 'Europe/Zurich', workoutType: 'run-easy' }])[0].message, /during Flight/);
  // 09:00 in Zurich, an hour and a half after landing: a warning.
  assert.match(issues([{ title: '🏃 Run', start: '2026-11-13T09:00:00', end: '2026-11-13T09:30:00', timeZone: 'Europe/Zurich', workoutType: 'run-easy' }])[0].message, /after landing/);
  // 04:30 in New York is outside normal hours.
  assert.equal(issues([{ title: '🏃 Run', start: '2026-11-12T04:30:00', end: '2026-11-12T05:00:00', timeZone: 'America/New_York', workoutType: 'run-easy' }])[0].level, 'warn');
});

test('R1 and R2 only warn on a day Paolo arranged himself', () => {
  const p = good();
  p.events[1] = easyRun('2026-11-03', '17:00', '17:20');
  const opts = { weekStart: W, request: { kind: 'weekly', hours: 10, gym: 2, daysOff: ['2026-11-06'] } };
  assert.deepEqual(ids(checkProposal(p, opts).issues), ['R1:fail', 'R2:fail']);
  assert.deepEqual(ids(checkProposal({ ...p, placedDays: ['2026-11-03'] }, opts).issues), ['R1:warn', 'R2:warn']);
});
