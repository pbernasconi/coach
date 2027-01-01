import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ensureWorkflowsEnabled, SCHEDULED_WORKFLOWS } from './keepalive.mjs';

test('skips cleanly when GITHUB_DISPATCH_TOKEN is missing', async () => {
  const res = await ensureWorkflowsEnabled({ token: null });
  assert.match(res.skipped, /not set/);
  assert.deepEqual(res.results, []);
});

test('calls GitHub enable endpoint for each scheduled workflow', async () => {
  const calls = [];
  const res = await ensureWorkflowsEnabled({
    token: 'tok',
    repo: 'pbernasconi/coach',
    fetchFn: async (url, init) => {
      calls.push([url, init.method]);
      return { ok: true, status: 204 };
    },
  });
  assert.equal(res.results.length, SCHEDULED_WORKFLOWS.length);
  assert.ok(res.results.every((r) => r.ok && r.status === 204));
  assert.deepEqual(calls, [
    ['https://api.github.com/repos/pbernasconi/coach/actions/workflows/sync.yml/enable', 'PUT'],
    ['https://api.github.com/repos/pbernasconi/coach/actions/workflows/garmin.yml/enable', 'PUT'],
  ]);
});
