// The strength workouts that scripts/lift-plan.mjs plans in Lift, from the database: a window of days, and the Lift
// sessions of every workout outside it.

/**
 * @param {any} sql
 * @param {string} userId
 * @param {string} first YYYY-MM-DD, today
 * @param {string} last YYYY-MM-DD, the last day of the window
 * @returns {Promise<{ rows: { id: string, day: string, status: string, lift_template: string | null, lift_session_id: string | null, description: string | null, week: string }[], linkedElsewhere: Set<string> }>}
 *   `linkedElsewhere`: the sessions of workouts before and after the window, for planEntries (lift-plan.mjs), so a
 *   session planned further ahead is not taken for one that no workout uses any more
 */
export async function loadLiftPlanRows(sql, userId, first, last) {
  const [rows, elsewhere] = await Promise.all([
    sql`
      SELECT a.id, to_char(a.scheduled_date, 'YYYY-MM-DD') AS day, a.status, a.lift_template, a.lift_session_id,
        a.description, to_char(p.week_start_date, 'YYYY-MM-DD') AS week
      FROM training_plan_activities a JOIN training_plans p ON p.id = a.plan_id
      WHERE p.user_id = ${userId} AND a.scheduled_date >= ${first} AND a.scheduled_date < ${last}::date + 1
        AND (a.lift_template IS NOT NULL OR a.lift_session_id IS NOT NULL)
      ORDER BY a.scheduled_date, a.sort_order`,
    sql`
      SELECT a.lift_session_id FROM training_plan_activities a JOIN training_plans p ON p.id = a.plan_id
      WHERE p.user_id = ${userId} AND a.lift_session_id IS NOT NULL
        AND (a.scheduled_date < ${first} OR a.scheduled_date >= ${last}::date + 1)`,
  ]);
  return { rows, linkedElsewhere: new Set(elsewhere.map((r) => r.lift_session_id)) };
}
