'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Bike, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { swapRunToZwiftAction } from '@/app/(dashboard)/plan/actions';
import { plainTitle } from '@/lib/plan/calendar.mjs';
import { cn } from '@/lib/utils';

type Props = {
  workoutId: string;
  onSwapped?: (date: string) => void;
  className?: string;
};

/**
 * 1-tap rescue action on a planned run: turns it into an equivalent-duration Zwift ride (keeping quality bank/level
 * or converting easy/long runs to steady Z2) and pushes the .zwo to intervals.icu immediately.
 */
export default function SwapToZwiftButton({ workoutId, onSwapped, className }: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();

  const runSwap = () => {
    start(async () => {
      try {
        const res = await swapRunToZwiftAction(workoutId);
        if ('error' in res) {
          toast.error(res.error, { action: { label: 'Retry', onClick: runSwap } });
          return;
        }
        toast.success(`Swapped to ${plainTitle(res.title)} · syncing to Zwift`);
        onSwapped?.(res.date);
        router.refresh();
      } catch {
        toast.error('Could not swap workout to Zwift', { action: { label: 'Retry', onClick: runSwap } });
      }
    });
  };

  return (
    <button
      type="button"
      onClick={runSwap}
      disabled={pending}
      aria-label="Swap run to Zwift"
      className={cn(
        'inline-flex min-h-8 items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium text-[var(--viz-ink)] transition-[scale,background-color,opacity] hover:bg-accent active:scale-[0.96] disabled:pointer-events-none disabled:opacity-50',
        className
      )}
    >
      {pending ? <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" /> : <Bike aria-hidden className="h-3.5 w-3.5" />}
      <span>{pending ? 'Swapping…' : 'Swap → Zwift'}</span>
    </button>
  );
}
