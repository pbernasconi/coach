#!/usr/bin/env node
/**
 * The fast local check (`npm run check:changed`): type check, lint, and tests for what this branch changed against
 * origin/main, with uncommitted and untracked files. CI (.github/workflows/web.yml) still checks everything.
 *
 * A stacked branch can name its base: `npm run check:changed -- my-base`.
 * The steps run one at a time, so many agents can check at once on one machine.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const KOBO = 'web-standards/kobo-web/';
const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
/** Files that no web type check and no `npm test` reads. */
const NOT_WEB = /^(?:lift|ios-standards|web-standards|devices|\.github|\.claude)\/|^[^/]+\.md$/;

/**
 * The steps for a list of changed files (paths from the repo root; `exists` is false for a deleted file).
 * @param {{ path: string, exists: boolean }[]} files
 * @returns {{ name: string, cwd: string, cmd: string[] }[]}
 */
export function planSteps(files) {
  const web = files.some((f) => !NOT_WEB.test(f.path));
  const kobo = files.filter((f) => f.path.startsWith(KOBO) && !f.path.endsWith('.md'));
  const steps = [];

  // The app compiles the Kobo source, so a Kobo change can break the app's types.
  if (web || kobo.length) steps.push({ name: 'typecheck', cwd: '.', cmd: ['npm', 'run', '-s', 'typecheck'] });
  if (kobo.length) steps.push({ name: 'kobo typecheck', cwd: KOBO, cmd: ['npm', 'run', '-s', 'typecheck'] });

  // A changed ESLint config can change the result of every file.
  const lintAll = files.some((f) => f.path === 'eslint.config.mjs');
  const lint = files.filter((f) => f.exists && CODE.test(f.path) && !f.path.startsWith(KOBO)).map((f) => f.path);
  if (lintAll || lint.length) {
    const args = lintAll ? [] : ['--', '--no-warn-ignored', ...lint];
    steps.push({ name: 'lint', cwd: '.', cmd: ['npm', 'run', '-s', 'lint', ...args] });
  }

  // `node --test` cannot find related tests, and some tests read other files (prompts, CSS, Python). The full run
  // takes seconds.
  if (web) steps.push({ name: 'test', cwd: '.', cmd: ['npm', 'test', '-s'] });

  if (kobo.length) {
    steps.push({ name: 'kobo conformance', cwd: KOBO, cmd: ['npm', 'run', '-s', 'conformance'] });
    const paths = kobo.filter((f) => f.exists).map((f) => f.path.slice(KOBO.length));
    const related = paths.filter((p) => /^(?:src|tests)\//.test(p) && (CODE.test(p) || p.endsWith('.json')));
    // Vitest follows imports only, and brandContrast reads the CSS from disk. For a config or setup change it is one
    // quick test that proves the config loads; CI runs the full suite.
    if (paths.some((p) => /\.css$|^tests\/setup\.ts$|^(?:package|tsconfig)\.json$|^vitest\.config/.test(p))) {
      related.push('tests/brandContrast.test.ts');
    }
    if (related.length) {
      steps.push({
        name: 'kobo test',
        cwd: KOBO,
        cmd: ['npx', 'vitest', 'related', ...related, '--run', '--passWithNoTests', '--reporter=dot', '--silent'],
      });
    }
  }
  return steps;
}

function changedFiles(against) {
  const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  const base = git('merge-base', against, 'HEAD').trim();
  const names = git('diff', '--name-only', '--no-renames', '-z', base) + git('ls-files', '--others', '--exclude-standard', '-z');
  return [...new Set(names.split('\0').filter(Boolean))].map((path) => ({ path, exists: existsSync(ROOT + path) }));
}

function main() {
  const against = process.argv[2] ?? 'origin/main';
  const files = changedFiles(against);
  const steps = planSteps(files);
  console.log(`${files.length} changed file(s) against ${against}: ${steps.map((s) => s.name).join(', ') || 'nothing to check'}`);
  // Short output: agents read it.
  const env = { ...process.env, TEST_REPORTER: 'dot' };
  const failed = [];
  for (const { name, cwd, cmd } of steps) {
    const start = Date.now();
    const { status, signal, error } = spawnSync(cmd[0], cmd.slice(1), { cwd: ROOT + cwd, stdio: 'inherit', env });
    if (status !== 0) failed.push(name);
    // A run that another process stopped is not a test failure: say so.
    const why = error ? `: ${error.message}` : signal ? `: stopped by ${signal}` : status ? `: exit ${status}` : '';
    console.log(`${status === 0 ? '✓' : '✗'} ${name} (${((Date.now() - start) / 1000).toFixed(1)}s)${why}`);
  }
  if (failed.length) {
    console.error(`Failed: ${failed.join(', ')}`);
    process.exit(1);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
