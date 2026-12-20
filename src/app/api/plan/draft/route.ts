/**
 * The draft Coach is writing, for the web's planning screen to read every second: its status, what Coach is doing, and
 * the notes, decisions and sessions so far. One small query, not the whole screen (planner-week.ts). For the signed-in
 * owner.
 *
 *   GET /api/plan/draft?id=<proposal id>   200 DraftSoFar; 404 when there is no such request
 */

import { COACH_ID, coachWebRoute } from '@/lib/coach-chat/web-route';
import { loadDraftSoFar } from '@/lib/plan/planner-week';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get('id') ?? '';
  return coachWebRoute(request, 'draft', async ({ userId }) => {
    const draft = COACH_ID.test(id) ? await loadDraftSoFar(userId, id) : null;
    return draft ? { status: 200, body: draft } : { status: 404, body: { error: 'No such draft' } };
  });
}
