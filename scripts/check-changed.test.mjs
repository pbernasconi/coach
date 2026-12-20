import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planSteps } from './check-changed.mjs';

const plan = (...paths) => planSteps(paths.map((path) => ({ path, exists: true })));
const names = (steps) => steps.map((s) => s.name);
const cmd = (steps, name) => steps.find((s) => s.name === name).cmd;

test('docs and the iPhone app need no web check', () => {
  assert.deepEqual(plan('CLAUDE.md', 'lift/ios/App.swift', '.github/workflows/ios.yml'), []);
});

test('a web file: types, lint on that file only, and the unit tests', () => {
  const path = 'src/app/(dashboard)/activities/[id]/page.tsx';
  const steps = plan(path);
  assert.deepEqual(names(steps), ['typecheck', 'lint', 'test']);
  assert.deepEqual(cmd(steps, 'lint').slice(-2), ['--no-warn-ignored', path]);
});

test('a planner prompt (.md under src) runs the tests: they compare it with the bundle', () => {
  assert.deepEqual(names(plan('src/lib/planner/prompts/week.md')), ['typecheck', 'test']);
});

test('a deleted file is not linted', () => {
  assert.deepEqual(names(planSteps([{ path: 'src/lib/old.ts', exists: false }])), ['typecheck', 'test']);
});

test('a changed ESLint config lints everything', () => {
  assert.deepEqual(cmd(plan('eslint.config.mjs', 'src/a.ts'), 'lint'), ['npm', 'run', '-s', 'lint']);
});

test('a Kobo component: both type checks, conformance and its related tests', () => {
  const steps = plan('web-standards/kobo-web/src/components/Button.tsx');
  assert.deepEqual(names(steps), ['typecheck', 'kobo typecheck', 'kobo conformance', 'kobo test']);
  assert.deepEqual(cmd(steps, 'kobo test').slice(1, 4), ['vitest', 'related', 'src/components/Button.tsx']);
});

test('Kobo tokens or config run the one test that reads the CSS from disk, not the full suite', () => {
  for (const file of ['src/tokens/tokens.css', 'vitest.config.ts']) {
    const kobo = cmd(plan(`web-standards/kobo-web/${file}`), 'kobo test');
    assert.deepEqual(kobo.slice(1, 4), ['vitest', 'related', 'tests/brandContrast.test.ts']);
  }
});
