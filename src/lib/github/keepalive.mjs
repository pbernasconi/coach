// Keeps GitHub Actions scheduled workflows (sync.yml, garmin.yml) enabled so GitHub's 60-day commit-inactivity rule
// never silently stops Coach's hourly syncs. Called once a day from Vercel's /api/cron/strava (vercel.json), which
// never disables on repo inactivity. Uses the existing GITHUB_DISPATCH_TOKEN (Actions: read and write). Pure-ish; node --test.

export const SCHEDULED_WORKFLOWS = ['sync.yml', 'garmin.yml'];

/**
 * Calls GitHub's idempotent `PUT /actions/workflows/{workflow}/enable` endpoint for each scheduled workflow.
 * Never throws; returns per-workflow status for logging.
 * @param {{ token?: string | null, repo?: string, workflows?: string[], fetchFn?: typeof fetch }} [opts]
 */
export async function ensureWorkflowsEnabled({
  token = process.env.GITHUB_DISPATCH_TOKEN,
  repo = process.env.GITHUB_REPO ?? 'pbernasconi/coach',
  workflows = SCHEDULED_WORKFLOWS,
  fetchFn = fetch,
} = {}) {
  if (!token) return { skipped: 'GITHUB_DISPATCH_TOKEN not set', results: [] };
  const results = [];
  for (const file of workflows) {
    try {
      const res = await fetchFn(`https://api.github.com/repos/${repo}/actions/workflows/${encodeURIComponent(file)}/enable`, {
        method: 'PUT',
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
        },
        signal: AbortSignal.timeout(10_000),
      });
      results.push({ file, ok: res.ok, status: res.status });
    } catch (error) {
      results.push({ file, ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { results };
}
