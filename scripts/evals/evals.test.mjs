import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { checkProposal } from '../../src/lib/plan/rules.mjs';
import { planWeek } from '../../src/lib/planner/plan-week.mjs';
import { codeGrades, verdictOf } from './graders.mjs';
import { plannerCases, SCREEN_WEEK } from './planner-cases.mjs';
import { compare, fingerprint, GATE, gateProblems, summary } from './report.mjs';

const SIGNED = new URL('planner-signed.json', import.meta.url);
const CASES = plannerCases();
const byId = (id) => CASES.find((c) => c.id === id);
/** A client that answers the planner's request with `weeks`, one by one. */
const fake = (...weeks) => ({ beta: { messages: { stream: () => ({ finalMessage: async () => ({ model: 'claude-sonnet-5-5', stop_reason: 'tool_use', usage: {}, content: [{ type: 'tool_use', id: 't', name: 'submit_week', input: weeks.shift() }] }) }) } } });
const gradesOf = async (c, ...weeks) => Object.fromEntries(codeGrades(c, await planWeek({ client: fake(...weeks), ...c })).map((g) => [g.id, g.passed]));

test('the planner prompt, tool and model have a passed eval run', () => {
  assert.ok(existsSync(SIGNED), 'No eval run has passed yet. Run `npm run eval:planner`.');
  const signed = JSON.parse(readFileSync(SIGNED, 'utf8'));
  assert.equal(signed.fingerprint, fingerprint(), 'The planner\'s prompt (prompts/week*.md), its submit_week tool, model or effort changed. Run `npm run eval:planner` (about $2) and commit scripts/evals/planner-signed.json.');
});

test('the fingerprint changes with each part it vouches for', () => {
  const parts = { prompt: 'a', tool: { name: 't' }, model: 'm', effort: 'low' };
  for (const change of [{ prompt: 'b' }, { tool: { name: 'u' } }, { model: 'n' }, { effort: 'high' }]) assert.notEqual(fingerprint({ ...parts, ...change }), fingerprint(parts));
});

test('each case has its own id, and the week on his screen keeps every rule', () => {
  assert.equal(new Set(CASES.map((c) => c.id)).size, CASES.length);
  const c = byId('change-rest-day');
  assert.deepEqual(checkProposal(c.revisePlan, { weekStart: c.request.weekStart, request: c.request, context: c.context }).issues, []);
});

test('a good week passes the code grades, and a change that does nothing fails them', async () => {
  assert.deepEqual(new Set(Object.values(await gradesOf(byId('new-normal'), SCREEN_WEEK))), new Set([true]));
  const idle = await gradesOf(byId('change-rest-day'), { days: [SCREEN_WEEK.days[0]], headline: 'Monday is rest' });
  assert.equal(idle['Monday is empty'], false);
  assert.equal(idle.rules, true);
  const rest = await gradesOf(byId('change-rest-day'), { days: [{ day: 'Mon', rest: 'He asked' }, { day: 'Tue', at: '07:00', do: SCREEN_WEEK.days[0].do }, { day: 'Wed', at: '07:00', do: SCREEN_WEEK.days[1].do }, { day: 'Thu', at: '07:00', do: SCREEN_WEEK.days[2].do }] });
  assert.deepEqual([rest['Monday is empty'], rest['both lifts stay'], rest['the weekend stays']], [true, true, true]);
});

test('his note wins over the long-run rule: Claude hears it once, then the plan is saved', async () => {
  const c = byId('change-ride-for-run');
  const rideInstead = { days: [{ day: 'Sun', at: '08:00', do: [{ s: 'ride-long', min: 150, why: 'He asked' }] }], headline: 'A ride, no long run' };
  const r = await planWeek({ client: fake(rideInstead, rideInstead), ...c });
  assert.equal(r.stop, 'saved');
  assert.equal(r.submits, 2);
  assert.match(r.firstDraftProblems.join(), /R6: .*If his note asks for this/);
  assert.ok(codeGrades(c, r).every((g) => g.passed));
  // A rule that is not his call still blocks: two lifts in a row.
  const inARow = { days: [{ day: 'Tue', at: '07:00', do: [{ s: 'upper', min: 60, why: 'x' }] }], headline: 'h' };
  assert.equal((await planWeek({ client: fake(inARow, inARow, inARow), ...c })).stop, 'repairs_used');
});

test('a run with no plan fails, and a judge without a verdict is never a pass', () => {
  assert.deepEqual(codeGrades(CASES[0], { plan: null, stop: 'refusal' }).map((g) => g.passed), [false]);
  const say = (text, stop_reason = 'end_turn') => verdictOf({ stop_reason, content: [{ type: 'text', text }] });
  assert.deepEqual(say('{"reason":"all hold","asked":true,"truthful":false,"message":true,"messageReason":""}'), { asked: true, truthful: false, message: true, reason: 'all hold' });
  for (const bad of [say('{"asked":true'), say('{"asked":"yes","truthful":true}'), say('{"asked":true,"truthful":true}', 'max_tokens'), verdictOf(null)]) assert.deepEqual([bad.asked, bad.truthful], [false, false]);
});

test('the gate: pass rate, each case, time, cost and the number of trials', () => {
  const cases = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }];
  const trial = (caseId, passed, more = {}) => ({ caseId, trial: 1, grades: [{ id: 'x', passed, reason: 'why' }], seconds: 10, usd: 0.04, judgeUsd: 0.01, submits: 1, ...more });
  const runs = (id, ...passed) => passed.map((p) => trial(id, p));
  const good = summary(cases, [...runs('a', true, true, true), ...runs('b', true, true, true)]);
  assert.deepEqual(gateProblems(good), []);
  assert.ok(Math.abs(good.totalUsd - 0.3) < 1e-9);
  const flaky = summary(cases, [...runs('a', true, true, true), ...runs('b', true, false, false)]);
  assert.match(gateProblems(flaky).join(), /67% of the trials.*b passed 1 of 3/);
  assert.deepEqual(flaky.cases[1].reasons, ['x: why']);
  assert.match(gateProblems(summary(cases, [...runs('a', true, true, true), ...runs('b', true)])).join(), /3 trials/);
  const slow = [...runs('a', true, true, true), ...runs('b', true, true, true)].map((t) => ({ ...t, seconds: GATE.medianSeconds + 1, usd: GATE.meanUsd + 0.01 }));
  assert.equal(gateProblems(summary(cases, slow)).length, 2);
  assert.deepEqual(compare(good, flaky).worse, ['b 3/3 → 1/3']);
  // A trial that threw is a failed trial.
  assert.equal(summary(cases, [trial('a', true, { error: 'timeout' })]).passed, 0);
});
