import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isBadToolJson, MAX_BAD_JSON, MAX_SUBMITS, planWithClaude } from './loop.mjs';

const usage = { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 10000, cache_creation_input_tokens: 0 };
const MON = '2026-12-14';
/** A week whose Monday run is `min` long: the tests tell the drafts apart by it. */
const week = (min) => ({ days: [{ day: 'Mon', at: '07:00', do: [{ s: 'run-easy', min, why: 'w' }] }], headline: 'h' });
const lengthOf = (plan) => (plan ? (Date.parse(plan.events[0].end) - Date.parse(plan.events[0].start)) / 60_000 : null);
const submit = (input, id = 't1') => ({ type: 'tool_use', id, name: 'submit_week', input });
/** planWithClaude for the tests' week. */
const plan_ = (p) => planWithClaude({ system: 'S', user: 'U', weekStart: MON, ...p });
const reply = (content, stop_reason = 'tool_use') => ({ content, stop_reason, usage, model: 'claude-opus-5-5' });

/** A fake client that answers each request with the next scripted message and records the requests. */
function fake(replies) {
  const calls = [];
  return {
    calls,
    beta: { messages: { stream: (params) => { calls.push(structuredClone(params)); const r = replies.shift(); return { finalMessage: async () => r }; } } },
  };
}

const okCheck = () => ({ ok: true });

test('saves a plan that passes on the first submit', async () => {
  const client = fake([reply([submit(week(10))])]);
  const r = await plan_({ client, check: okCheck });
  assert.equal(r.stop, 'saved');
  assert.equal(lengthOf(r.plan), 10);
  assert.deepEqual(r.firstDraftProblems, []);
  assert.equal(r.turns, 1);
  const p = client.calls[0];
  assert.equal(p.system, 'S');
  assert.deepEqual(p.tool_choice, { type: 'auto' });
  assert.deepEqual(p.thinking, { type: 'adaptive', display: 'summarized' });
  assert.ok(r.usage.usd > 0);
});

test('sends the problems back and saves the repaired plan', async () => {
  const client = fake([reply([submit(week(10), 'a')]), reply([submit(week(20), 'b')])]);
  const check = (plan) => (lengthOf(plan) === 20 ? { ok: true } : { ok: false, problems: ['R1: two lifts'], saveable: true });
  const r = await plan_({ client, check });
  assert.equal(r.stop, 'saved');
  assert.equal(lengthOf(r.plan), 20);
  assert.deepEqual(r.firstDraftProblems, ['R1: two lifts']);
  const last = client.calls[1].messages.at(-1);
  assert.equal(last.role, 'user');
  assert.equal(last.content[0].tool_use_id, 'a');
  assert.equal(last.content[0].is_error, true);
  assert.match(last.content[0].content, /R1: two lifts/);
});

test('keeps the saveable draft with the fewest problems when the repairs run out', async () => {
  const drafts = [week(10), week(20), week(30)];
  const problems = { 10: 2, 20: 1, 30: 3 };
  const client = fake(drafts.map((d, i) => reply([submit(d, `t${i}`)])));
  const check = (plan) => ({ ok: false, problems: Array(problems[lengthOf(plan)]).fill('x'), saveable: true });
  const r = await plan_({ client, check });
  assert.equal(r.stop, 'repairs_used');
  assert.equal(r.submits, MAX_SUBMITS);
  assert.equal(lengthOf(r.plan), 20);
});

test('never returns a plan that fails the format', async () => {
  const client = fake([0, 1, 2].map((i) => reply([submit(week(30), `t${i}`)])));
  const r = await plan_({ client, check: () => ({ ok: false, problems: ['bad'], saveable: false }) });
  assert.equal(r.stop, 'repairs_used');
  assert.equal(r.plan, null);
});

test('nudges once when Claude answers in text, then gives up', async () => {
  const text = reply([{ type: 'text', text: 'Here is the plan...' }], 'end_turn');
  const client = fake([text, { ...text }]);
  const r = await plan_({ client, check: okCheck });
  assert.equal(r.stop, 'no_submit');
  assert.equal(client.calls.length, 2);
  assert.match(client.calls[1].messages.at(-1).content, /submit_week/);
});

test('a nudge that works saves the plan', async () => {
  const client = fake([reply([{ type: 'text', text: 'hm' }], 'end_turn'), reply([submit(week(10))])]);
  const r = await plan_({ client, check: okCheck });
  assert.equal(r.stop, 'saved');
});

test('stops on a refusal or max_tokens', async () => {
  for (const stop of ['refusal', 'max_tokens']) {
    const r = await plan_({ client: fake([reply([], stop)]), check: okCheck });
    assert.equal(r.stop, stop);
    assert.equal(r.plan, null);
  }
});

test('starts no request after the deadline', async () => {
  let t = 0;
  const client = fake([reply([submit(week(10), 'a')]), reply([submit(week(20), 'b')])]);
  const check = () => { t = 100; return { ok: false, problems: ['x'], saveable: true }; };
  const r = await plan_({ client, check, deadline: 50, now: () => t });
  assert.equal(r.stop, 'deadline');
  assert.equal(client.calls.length, 1);
  assert.equal(lengthOf(r.plan), 10);
});

test('a week with a session Coach does not know goes back with the names', async () => {
  const bad = { days: [{ day: 'Mon', at: '07:00', do: [{ s: 'crossfit', min: 30, why: 'w' }] }] };
  const client = fake([reply([submit(bad)]), reply([submit(week(10))])]);
  const r = await plan_({ client, check: okCheck });
  assert.equal(r.stop, 'saved');
  assert.match(client.calls[1].messages.at(-1).content[0].content, /"crossfit" is not a session/);
});

test('a fix keeps the days it does not send, and a change keeps the days of the plan it starts from', async () => {
  const tue = (min) => ({ days: [{ day: 'Tue', at: '07:00', do: [{ s: 'run-easy', min, why: 'w' }] }] });
  const base = { events: [{ title: 'Saturday ride', start: '2026-12-19T09:00:00', end: '2026-12-19T12:00:00' }] };
  const client = fake([reply([submit(week(10))]), reply([submit(tue(30))])]);
  let tries = 0;
  const r = await plan_({ client, base, check: () => (++tries === 1 ? { ok: false, problems: ['x'], saveable: true } : { ok: true }) });
  assert.deepEqual(r.plan.events.map((e) => e.start.slice(0, 10)), ['2026-12-14', '2026-12-15', '2026-12-19']);
});

test('hands on the words and sessions written so far, then what it fixes', async () => {
  const drafts = [];
  let t = 0;
  let turn = 0;
  const client = {
    beta: { messages: { stream: () => {
      const handlers = {};
      return {
        on: (name, fn) => { handlers[name] = fn; },
        finalMessage: async () => {
          const say = (snapshot, wait) => { t += wait; handlers.inputJson('', snapshot); };
          if (turn++) return reply([submit(week(20))]);
          handlers.thinking('So', 'So his form is low.');
          t += 1000;
          handlers.text('Your', 'Your form is −15.');
          t += 1000;
          say({ notes: ['Form'] }, 0);
          say({ notes: ['Form −15'] }, 100); // too soon after the last one
          say({ notes: ['Form −15'], days: [...week(10).days, { day: 'Tue' }] }, 1000);
          return reply([submit(week(10))]);
        },
      };
    } } },
  };
  const check = (plan) => (lengthOf(plan) === 20 ? { ok: true } : { ok: false, problems: ['R8: too long'], saveable: true });
  const r = await plan_({ client, check, now: () => t, onDraft: (p, live) => drafts.push([p.review.reasoning[0], p.events.length, live.step, live.problems ?? null, live.text ?? null, live.thought]) });
  assert.equal(r.stop, 'saved');
  assert.deepEqual(drafts.map((d) => d.pop()), Array(5).fill('So his form is low.'));
  assert.deepEqual(drafts, [
    [undefined, 0, 'writing', null, null], [undefined, 0, 'writing', null, 'Your form is −15.'], ['Form', 0, 'writing', null, 'Your form is −15.'],
    ['Form −15', 1, 'writing', null, 'Your form is −15.'], [undefined, 1, 'fixing', ['R8: too long'], 'Your form is −15.'],
  ]);
});

/** A client whose first `n` requests throw the SDK's broken tool JSON error, then answers with `replies`. */
function garbled(n, replies) {
  const calls = [];
  return {
    calls,
    beta: { messages: { stream: (params) => {
      calls.push(structuredClone(params));
      if (calls.length <= n) return { finalMessage: async () => { throw new Error('Unable to parse tool parameter JSON from model. Please retry your request or adjust your prompt. Error: SyntaxError. JSON: {"plan":{"events":[{"title":"x}'); } };
      const r = replies.shift();
      return { finalMessage: async () => r };
    } } },
  };
}

test('asks again when the plan comes back as broken JSON, and saves the next one', async () => {
  const client = garbled(1, [reply([submit(week(10))])]);
  const r = await plan_({ client, check: okCheck });
  assert.equal(r.stop, 'saved');
  assert.equal(client.calls.length, 2);
  assert.deepEqual(client.calls[1].messages, client.calls[0].messages);
});

test('stops with bad_json after the broken-JSON retries, and never throws', async () => {
  const client = garbled(MAX_BAD_JSON + 1, []);
  const r = await plan_({ client, check: okCheck });
  assert.equal(r.stop, 'bad_json');
  assert.equal(r.plan, null);
});

test('an API error is not broken JSON: it still throws', async () => {
  const err = Object.assign(new Error('Overloaded'), { status: 529 });
  assert.equal(isBadToolJson(err), false);
  const client = { beta: { messages: { stream: () => ({ finalMessage: async () => { throw err; } }) } } };
  await assert.rejects(plan_({ client, check: okCheck }), /Overloaded/);
});

test('a plan whose raw JSON is invalid (an unescaped quote the SDK read as a short title) goes back to be fixed', async () => {
  const calls = [];
  const streams = [
    { json: '{"headline":"the "easy" run"}', input: { ...week(10), headline: 'the ' } },
    { json: JSON.stringify(week(20)), input: week(20) },
  ];
  const client = {
    beta: { messages: { stream: (params) => {
      calls.push(structuredClone(params));
      const s = streams.shift();
      const handlers = {};
      return {
        on: (name, fn) => { handlers[name] = fn; },
        finalMessage: async () => {
          handlers.streamEvent?.({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: s.json } });
          return reply([{ type: 'tool_use', id: `t${calls.length}`, name: 'submit_week', input: s.input }]);
        },
      };
    } } },
  };
  const r = await plan_({ client, check: okCheck });
  assert.equal(r.stop, 'saved');
  assert.equal(lengthOf(r.plan), 20);
  const back = calls[1].messages.at(-1).content[0];
  assert.equal(back.is_error, true);
  assert.match(back.content, /not valid JSON/);
});
