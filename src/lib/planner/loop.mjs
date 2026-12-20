// The server planner's conversation with Claude: one request with the prompt and the week, then submit_week calls until
// a plan passes Coach's checks or the caps run out. A fix sends only the days that change (week-plan.mjs applyWeek).
// The client is passed in, so the tests drive it with a fake. No database here (run.ts saves the result).
//
// Speed and cost (2026-12-13, the week of 2026-12-14): Opus 5.5 with the full prompt took 36–39 s and about $0.25 a
// draft, half of it hidden thinking. Sonnet 5.5 with the short prompt, low effort, and Coach's code
// filling in the sessions takes 10–12 s for a change and 13–28 s for a week, at $0.03–0.06 (npm run eval:planner). It
// thinks, writes Paolo a short text on the week, then makes the tool call; he watches all three.

import { addUsage, NO_USAGE } from './cost.mjs';
import { applyWeek, SUBMIT_WEEK, weekSoFar } from './week-plan.mjs';

export const MODEL = 'claude-sonnet-5-5';
/** At most this many submit_week calls: the first draft and two repairs. */
export const MAX_SUBMITS = 3;
/** Requests to Claude in one run (submits plus a nudge when it answers without submitting). */
export const MAX_TURNS = 5;
/** How often a streaming draft is handed on (onDraft). */
export const DRAFT_EVERY_MS = 600;
/** Requests sent again when the plan came back as broken JSON (eager input streaming does not check it). */
export const MAX_BAD_JSON = 2;

/** It thinks before it writes: without that it did its sums, and the days it dropped, in the text to Paolo. He watches the summary. */
export const THINKING = { type: 'adaptive', display: 'summarized' };

/** Whether `text` is one complete, valid JSON value. @param {string} text */
function strictJson(text) {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * The SDK's error for a tool call whose input is not valid JSON. With `eager_input_streaming` the API streams the plan
 * as Claude writes it and does not check it, so a stray character or a cut-off plan throws from `finalMessage()`.
 * Only that error: the typed API errors (rate limit, auth, 5xx) are not bad JSON.
 * @param {unknown} e
 */
export function isBadToolJson(e) {
  return e instanceof Error && !('status' in e) && /Unable to parse tool parameter JSON/i.test(e.message);
}

/**
 * @typedef {{ ok: true } | { ok: false, problems: string[], saveable: boolean }} CheckResult
 *   saveable: the plan imports (only rules failed), so it can still go to Paolo when the repairs run out
 * @typedef {{ step: 'writing' | 'fixing', problems?: string[], thought?: string, text?: string }} Live  what Coach is doing, for the planning screen; thought: the summary of its thinking; text: what it writes to Paolo before the week
 * @typedef {{ plan: any, turns: number, submits: number, firstDraftProblems: string[] | null,
 *   usage: typeof NO_USAGE, model: string, stop: string }} PlanResult
 */

/**
 * @param {{
 *   client: { beta: { messages: { stream: (params: any, opts?: any) => { finalMessage: () => Promise<any>, on?: Function } } } },
 *   system: string, user: string, weekStart: string, base?: any, check: (plan: any) => CheckResult,
 *   effort?: 'low' | 'medium' | 'high', deadline?: number, now?: () => number, model?: string,
 *   onDraft?: (partial: any, live: Live) => void, stopAt?: number,
 * }} p  base: the plan a change starts from (its other days stay); deadline: epoch ms by which the last request must start; stopAt: epoch ms by which every request must have ended
 *   (the server function stops soon after); onDraft: the week written so far, while Claude writes
 * @returns {Promise<PlanResult>}
 */
export async function planWithClaude({ client, system, user, weekStart, base = null, check, effort = 'low', deadline = Infinity, stopAt = Infinity, now = Date.now, model = MODEL, onDraft }) {
  /** @type {any[]} */
  const messages = [{ role: 'user', content: user }];
  let usage = NO_USAGE;
  let submits = 0;
  /** @type {string[] | null} */
  let firstDraftProblems = null;
  /** @type {{ plan: any, problems?: number } | null} */
  let best = null;
  // The plan so far: a fix sends only the days that change.
  let plan = base;
  /** @type {Live} */
  let live = { step: 'writing' };
  let nudged = false;
  let badJson = 0;

  for (let turn = 1; turn <= MAX_TURNS + MAX_BAD_JSON; turn++) {
    if (now() > deadline) return result('deadline');
    const stream = client.beta.messages
      .stream({
        model,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        thinking: THINKING,
        output_config: { effort },
        // No prompt cache: drafts are hours apart, and writing the cache costs more than a short prompt.
        system,
        tools: [SUBMIT_WEEK],
        tool_choice: { type: 'auto' },
        messages,
      }, Number.isFinite(stopAt) ? { timeout: Math.max(20_000, stopAt - now()) } : undefined);
    // The raw JSON of each tool call as it streams: the SDK reads it with a tolerant parser, so an unescaped quote can
    // cut a title short with no error. It is parsed strictly once the call is complete (below).
    /** @type {Map<number, string>} */
    const raw = new Map();
    if (typeof stream.on === 'function') {
      stream.on('streamEvent', (/** @type {any} */ ev) => {
        if (ev?.type === 'content_block_delta' && ev.delta?.type === 'input_json_delta') {
          raw.set(ev.index, (raw.get(ev.index) ?? '') + String(ev.delta.partial_json ?? ''));
        }
      });
    }
    if (onDraft && typeof stream.on === 'function') {
      // The week streams in as Claude writes the tool call: hand on its words and sessions every DRAFT_EVERY_MS, so the
      // planning screen fills while Claude works.
      let last = -Infinity;
      const hand = (/** @type {Partial<Live>} */ words) => {
        // A fix is a few words on the fix: the text on the week stays on screen.
        if (live.step === 'fixing') return;
        live = { ...live, ...words };
        if (now() - last < DRAFT_EVERY_MS) return;
        last = now();
        onDraft(weekSoFar(plan, {}, weekStart), live);
      };
      stream.on('thinking', (/** @type {string} */ _delta, /** @type {string} */ thought) => hand({ thought }));
      stream.on('text', (/** @type {string} */ _delta, /** @type {string} */ text) => hand({ text }));
      stream.on('inputJson', (/** @type {string} */ _delta, /** @type {any} */ snapshot) => {
        if (!snapshot || typeof snapshot !== 'object' || now() - last < DRAFT_EVERY_MS) return;
        last = now();
        onDraft(weekSoFar(plan, snapshot, weekStart), live);
      });
    }
    /** @type {any} */
    let message;
    try {
      message = await stream.finalMessage();
    } catch (e) {
      // The plan came back as broken JSON: there is no tool call to answer, so ask again (the same messages).
      if (!isBadToolJson(e)) throw e;
      badJson++;
      if (badJson > MAX_BAD_JSON) return result('bad_json');
      continue;
    }
    usage = addUsage(usage, message.usage, message.model ?? model);

    if (message.stop_reason === 'refusal') return result('refusal');
    if (message.stop_reason === 'max_tokens') return result('max_tokens');
    const calls = (message.content ?? []).filter((/** @type {any} */ b) => b.type === 'tool_use');
    messages.push({ role: 'assistant', content: message.content });

    if (!calls.length) {
      // It answered in text. Ask once for the tool call, then give up.
      if (nudged) return result('no_submit');
      nudged = true;
      messages.push({ role: 'user', content: 'Call submit_week with the week; don\'t write it as text.' });
      continue;
    }

    /** @type {any[]} */
    const results = [];
    let saved = false;
    for (const call of calls) {
      const json = raw.get((message.content ?? []).indexOf(call));
      if (json != null && !strictJson(json)) {
        badJson++;
        submits++;
        results.push({ type: 'tool_result', tool_use_id: call.id, is_error: true, content: 'The plan was not valid JSON (an unescaped quote, a trailing comma or a stray character). Call submit_week again with valid JSON.' });
        continue;
      }
      if (call.name !== SUBMIT_WEEK.name) {
        results.push({ type: 'tool_result', tool_use_id: call.id, is_error: true, content: 'Use submit_week.' });
        continue;
      }
      submits++;
      const applied = applyWeek(plan, call.input ?? {}, weekStart);
      plan = applied.plan;
      /** @type {CheckResult} */
      const c = applied.problems.length ? { ok: false, problems: applied.problems, saveable: false } : check(plan);
      if (firstDraftProblems === null) firstDraftProblems = c.ok ? [] : c.problems;
      if (c.ok) {
        best = { plan };
        saved = true;
        results.push({ type: 'tool_result', tool_use_id: call.id, content: 'Saved. Paolo will review it. Stop here.' });
      } else {
        // A plan that only breaks a rule still goes to Paolo (with the rule shown) if the repairs run out.
        if (c.saveable && (!best || c.problems.length < (best.problems ?? Infinity))) best = { plan, problems: c.problems.length };
        live = { ...live, step: 'fixing', problems: c.problems };
        onDraft?.(weekSoFar(plan, {}, weekStart), live);
        const last = submits >= MAX_SUBMITS;
        results.push({
          type: 'tool_result', tool_use_id: call.id, is_error: true,
          content: `${last ? 'Last try used. ' : ''}Fix these and call submit_week again with only the days that change and no text (minutes as [], the same headline; notes and decisions as [], or whole again when the fix makes one untrue):\n- ${c.problems.join('\n- ')}`,
        });
      }
    }
    if (saved) return result('saved');
    if (submits >= MAX_SUBMITS) return result('repairs_used');
    messages.push({ role: 'user', content: results });
  }
  return result('turns_used');

  /** @param {string} stop @returns {PlanResult} */
  function result(stop) {
    return { plan: best?.plan ?? null, turns: messages.filter((m) => m.role === 'assistant').length, submits, firstDraftProblems, usage, model, stop };
  }
}
