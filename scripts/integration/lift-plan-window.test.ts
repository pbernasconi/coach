// Integration test: scripts/lift-plan.mjs plans a window of days (three weeks). The Lift session of a workout before or
// after that window stays; only a session that no workout uses any more goes. Needs DATABASE_URL to a database built by
// npm run db:migrate, and DATABASE_DRIVER=pg. Synthetic rows only.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { sql } from '@/db';
import { planEntries } from '@/lib/plan/lift-plan.mjs';
import { loadLiftPlanRows } from '@/lib/plan/lift-plan-rows.mjs';

const USER = 'user_lift_plan_window';
const FIRST = '2031-03-03';
const LAST = '2031-03-24';
const DAYS = { past: '2031-03-02', first: FIRST, last: LAST, after: '2031-03-25', far: '2031-04-20' };

before(async () => {
  // Created later than any other user, so the health test's owner (the first user) stays the same.
  await sql`INSERT INTO users (id, email, created_at) VALUES (${USER}, 'lift-plan-window@example.com', now() + interval '2 days')`;
  const plan = crypto.randomUUID();
  await sql`
    INSERT INTO training_plans (id, user_id, week_start_date, week_end_date, plan_content, ai_model, status)
    VALUES (${plan}, ${USER}, '2031-03-03', '2031-03-09', '', 'test', 'active')`;
  for (const [name, day] of Object.entries(DAYS)) {
    await sql`
      INSERT INTO training_plan_activities (id, plan_id, activity_type, title, scheduled_date, lift_template, lift_session_id)
      VALUES (${crypto.randomUUID()}, ${plan}, 'strength', ${name}, ${`${day}T17:00:00`}, 'Lower', ${`session-${name}`})`;
  }
});

test('a session planned after the window stays, one that no workout uses goes', async () => {
  const { rows, linkedElsewhere } = await loadLiftPlanRows(sql, USER, FIRST, LAST);
  const entries = planEntries(
    rows.map((r) => ({ id: r.id, day: r.day, status: r.status, liftTemplate: r.lift_template, liftSessionId: r.lift_session_id })),
    [...Object.keys(DAYS).map((name) => `session-${name}`), 'session-orphan'],
    linkedElsewhere
  );
  assert.deepEqual(entries.map((e) => [e.day, e.sessionId, 'remove' in e]), [
    [FIRST, 'session-first', false],
    [LAST, 'session-last', false],
    ['1970-01-01', 'session-orphan', true],
  ]);
});
