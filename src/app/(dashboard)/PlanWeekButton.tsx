'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import PlanWeekMenu from '@/components/plan/PlanWeekMenu';
import { addDays } from '@/lib/plan/week.mjs';
import { planButtonAction } from './planWeekActions';

const fmt = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { ...o, timeZone: 'UTC' });

/** "Nov 9–15" or "Nov 30 – Dec 6". */
function label(monday: string) {
  const end = addDays(monday, 6);
  return monday.slice(5, 7) === end.slice(5, 7)
    ? `${fmt(monday, { month: 'short', day: 'numeric' })}–${Number(end.slice(8))}`
    : `${fmt(monday, { month: 'short', day: 'numeric' })} – ${fmt(end, { month: 'short', day: 'numeric' })}`;
}

/**
 * The way into weekly planning: a small "Plan <week>" pill in the navbar that opens the planning screen (/plan/week)
 * on the nearest week with no accepted plan, and a chevron beside it with every week that can be planned (this week
 * and the seven after it). An orange dot shows when that week is due: it is this week, or next week at the weekend.
 * The server answers (planWeekActions.ts) on every page change, so an accept updates it.
 */
export default function PlanWeekButton() {
  const pathname = usePathname();
  // The server's answer, after mount and on every page change.
  const [state, setState] = useState<{ week: string; due: boolean; today: string } | null>(null);
  useEffect(() => {
    let live = true;
    planButtonAction().then((s) => { if (live && s) setState(s); }).catch(() => {});
    return () => { live = false; };
  }, [pathname]);
  if (!state) return <span className="hidden h-8 w-28 md:block" />;
  const on = pathname.startsWith('/plan/week');
  const pill = on ? 'border-brand/40 bg-brand-soft text-foreground' : 'border-brand-wash-line bg-background/70 text-muted-foreground hover:text-foreground';
  return (
    <div className="hidden items-center md:inline-flex">
      <Link
        href={`/plan/week?week=${state.week}`}
        title="Plan the week"
        className={cn(
          'inline-flex h-8 items-center gap-1.5 rounded-l-full border border-r-0 pr-2.5 pl-3 text-sm font-medium transition-colors outline-none',
          'focus-visible:ring-2 focus-visible:ring-ring', pill,
        )}
      >
        {state.due && <span aria-label="Due now" className="size-2 rounded-full bg-brand" />}
        Plan {label(state.week)}
      </Link>
      <PlanWeekMenu weekStart={null} today={state.today} align="end">
        <button type="button" aria-label="Plan another week"
          className={cn('inline-flex h-8 items-center rounded-r-full border pr-2 pl-1.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring', pill)}>
          <ChevronDown aria-hidden className="size-3.5" />
        </button>
      </PlanWeekMenu>
    </div>
  );
}
