/**
 * Weekly planning for the Lift iPhone app (lift/APP-API.md, "Weekly planning"): the web's /plan/week screen as JSON,
 * and its actions. Authenticated by the LIFT_SYNC_TOKEN bearer token, as the other /api/app routes.
 *
 *   GET  /api/app/plan/week?week=YYYY-MM-DD&tz=…   the week (default: the nearest unplanned): draft, calendar, last week, shape
 *   PUT  /api/app/plan/week?tz=…  { action, … }    draft | revise | undo | edit | accept → the week as GET, with
 *        `refusedText` when the draft could not take it; 400 for bad input
 */

import { appRoute, appWrite } from '@/lib/app-api/route';
import { plannerApp } from '@/lib/plan/planner-app.mjs';
import { acceptDraft, draftWeek, editDraftSession, reviseDraft, undoDraft, type EditOp } from '@/lib/plan/planner-ops';
import { defaultWeekStart, loadPlannerWeek } from '@/lib/plan/planner-week';
import { mondayOf } from '@/lib/plan/week.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Coach drafts in the background of a draft or revise request, up to 5 minutes.
export const maxDuration = 300;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The asked week's Monday, else the nearest week with no accepted plan. */
const weekOf = async (userId: string, week: string | null | undefined, today: string) =>
  week && DAY.test(week) ? mondayOf(week) : defaultWeekStart(userId, today);

export async function GET(request: Request) {
  const week = new URL(request.url).searchParams.get('week');
  const invalid = week && !DAY.test(week) ? 'week must be YYYY-MM-DD' : null;
  return appRoute(request, 'planning screen', async ({ userId, today }) => plannerApp(await loadPlannerWeek(userId, await weekOf(userId, week, today))), invalid);
}

type Body = {
  action?: string; weekStart?: string; proposalId?: string; answers?: Record<string, unknown>; note?: string; op?: EditOp;
};

export async function PUT(request: Request) {
  return appWrite(request, 'planning screen', async ({ userId, today }, raw) => {
    const b = (raw ?? {}) as Body;
    const id = String(b.proposalId ?? '');
    let monday = await weekOf(userId, b.weekStart, today);
    let note: string | null = null;
    let r: { ok: true } | { error: string } | { weekStart: string; note: string };
    switch (b.action) {
      case 'draft':
        r = await draftWeek(userId, monday, b.answers && typeof b.answers === 'object' ? b.answers : {});
        break;
      case 'revise':
        if (!b.note?.trim()) return { status: 400, body: { error: 'note is required' } };
        r = await reviseDraft(userId, id, b.note.trim().slice(0, 1000));
        break;
      case 'undo':
        r = await undoDraft(userId, id);
        break;
      case 'edit':
        if (!b.op || !['move', 'length', 'remove'].includes(b.op.kind) || !Number.isInteger(b.op.index)) {
          return { status: 400, body: { error: 'op must be { kind: move|length|remove, index, … }' } };
        }
        r = await editDraftSession(userId, id, b.op);
        break;
      case 'accept':
        r = await acceptDraft(userId, id);
        if ('weekStart' in r) {
          monday = r.weekStart;
          note = r.note;
        }
        break;
      default:
        return { status: 400, body: { error: 'action must be draft, revise, undo, edit or accept' } };
    }
    // A refusal still answers 200 with the week, so the phone can show the reason (it does not read a 4xx body).
    const refusedText = 'error' in r ? r.error : null;
    return { status: 200, body: { ...plannerApp(await loadPlannerWeek(userId, monday)), note, refusedText } };
  });
}
