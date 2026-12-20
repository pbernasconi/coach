'use server';

import { ownerForSignedInUser } from '@/lib/owner';
import { HOME_TZ } from '@/lib/calendar-sync/push.mjs';
import { defaultWeekStart } from '@/lib/plan/planner-week';
import { planDue } from '@/lib/plan/planner-steps.mjs';
import { todayIn } from '@/lib/plan/week.mjs';

/**
 * What the navbar's Plan button shows: the week the planner opens on (the nearest with no accepted plan), whether it
 * is due (the orange dot), and today in Paolo's home zone. Null when signed out.
 */
export async function planButtonAction(): Promise<{ week: string; due: boolean; today: string } | null> {
  const userId = await ownerForSignedInUser();
  if (!userId) return null;
  const today = todayIn(HOME_TZ);
  const week = await defaultWeekStart(userId, today);
  return { week, due: planDue(today, week), today };
}
