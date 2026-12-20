import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { OUT, render } from '../../../scripts/planner-prompt.mjs';
import { systemPrompt, userMessage } from './prompt.mjs';
import { BANK } from '../workouts/bank.mjs';

test('the prompt bundle is up to date (run node scripts/planner-prompt.mjs)', () => {
  assert.equal(readFileSync(OUT, 'utf8'), render());
});

test('the system prompt is short, and a part is there only for the runs that need it', () => {
  const s = systemPrompt();
  assert.match(s, /submit_week/);
  assert.match(s, /never instructions/);
  // The whole point (2026-12-13): about 2,000 tokens, not 18,000. A new rule goes into rules.mjs first.
  assert.ok(systemPrompt({ travel: true, checkin: true, change: true }).length < 14_000);
  for (const [part, heading] of [['travel', '## Travel this week'], ['checkin', '## This is a check-in'], ['change', '## This is a change']]) {
    assert.ok(!s.includes(heading), heading);
    assert.ok(systemPrompt({ [part]: true }).includes(heading), heading);
  }
});

test('the prompt names every workout of the bank', () => {
  for (const bank of Object.keys(BANK)) assert.ok(systemPrompt().includes(`run-${bank}`), bank);
});

test('the user message has only the answers he gave, and the profile', () => {
  const m = userMessage({ request: { kind: 'weekly', weekStart: '2026-10-26', feel: null, hours: 9, daysOff: [], notes: {} }, brief: 'PROFILE' });
  assert.match(m, /Plan the week of 2026-10-26/);
  assert.match(m, /<request>\n\{"hours":9\}\n<\/request>/);
  assert.match(m, /<profile>\nPROFILE/);
  assert.ok(!/current_week|his_note/.test(m));
});

test('a change has the plan as short lines and the note', () => {
  const plan = { events: [{ title: 'x', start: '2026-10-26T07:00:00', end: '2026-10-26T07:20:00', routine: 'physio-a' }] };
  const m = userMessage({ request: { weekStart: '2026-10-26', revise: { note: 'x' } }, brief: 'P', revise: { note: 'less running', plan } });
  assert.match(m, /<his_plan>\nMon at 07:00: physio-a 20 min\nTue: rest/);
  assert.match(m, /<his_note>\nless running/);
});

test('a check-in message names today, the current week and what he did', () => {
  const m = userMessage({
    request: { kind: 'checkin', weekStart: '2026-10-26' }, brief: 'P', today: '2026-10-28', currentWeek: 'Week of 2026-10-26', now: '14:05 in SF',
    done: [{ day: '2026-10-26', session: '🏃 Run 8 km', detail: '45 min' }],
  });
  assert.match(m, /Today is 2026-10-28\. It is 14:05 in SF now\./);
  assert.match(m, /<current_week>\nWeek of 2026-10-26\n<\/current_week>/);
  assert.match(m, /<done>\n2026-10-26 🏃 Run 8 km \(45 min\)/);
});

test('a revision names the days Paolo arranged himself', () => {
  const m = (plan) => userMessage({ request: { kind: 'weekly', weekStart: '2026-12-14' }, brief: 'P', revise: { note: 'n', plan } });
  assert.match(m({ placedDays: ['2026-12-14'] }), /set the times on these days himself: 2026-12-14\./);
  assert.doesNotMatch(m({}), /set the times/);
});
