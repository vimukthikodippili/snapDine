import { TableStatus } from '@snapdine/types';
import {
  BellRing,
  ChefHat,
  CircleCheck,
  Clock,
  ConciergeBell,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import * as React from 'react';
import { cn } from '../lib/utils';

export type StatusTone = 'success' | 'warning' | 'danger' | 'neutral';

// The shared status language (Module 1 tokens, Module 2 icons). Every screen
// that shows a table status goes through this map, so Admin, Waiter and
// Kitchen can never drift apart. Each status pairs a color with its own icon
// AND a text label — never color alone — so it reads for color-blind staff
// and on washed-out kitchen screens:
//   green + check = available, amber + clock = occupied,
//   red + bell = needs bill, gray + sparkles = cleaning.
export const TABLE_STATUS_META: Record<
  TableStatus,
  { label: string; tone: StatusTone; icon: LucideIcon; description: string }
> = {
  [TableStatus.AVAILABLE]: {
    label: 'Available',
    tone: 'success',
    icon: CircleCheck,
    description: 'Free and ready for guests',
  },
  [TableStatus.OCCUPIED]: {
    label: 'Occupied',
    tone: 'warning',
    icon: Clock,
    description: 'Guests seated, nothing cooking',
  },
  [TableStatus.ORDERED]: {
    label: 'Ordered',
    tone: 'warning',
    icon: ChefHat,
    description: 'Order with the kitchen',
  },
  [TableStatus.READY_TO_SERVE]: {
    label: 'Ready to serve',
    tone: 'success',
    icon: ConciergeBell,
    description: 'Food is ready for pickup',
  },
  [TableStatus.NEEDS_BILL]: {
    label: 'Needs bill',
    tone: 'danger',
    icon: BellRing,
    description: 'Guests asked for the bill',
  },
  [TableStatus.CLEANING]: {
    label: 'Cleaning',
    tone: 'neutral',
    icon: Sparkles,
    description: 'Being reset for the next guests',
  },
};

// Literal class strings (not interpolated) so Tailwind's scanner sees them.
export const TONE_CLASSES: Record<
  StatusTone,
  { badge: string; solid: string; tile: string; text: string }
> = {
  success: {
    badge: 'bg-tone-success-subtle text-tone-success-foreground',
    solid: 'bg-tone-success',
    tile: 'border-tone-success/35 bg-tone-success-subtle/70',
    text: 'text-tone-success-foreground',
  },
  warning: {
    badge: 'bg-tone-warning-subtle text-tone-warning-foreground',
    solid: 'bg-tone-warning',
    tile: 'border-tone-warning/40 bg-tone-warning-subtle/70',
    text: 'text-tone-warning-foreground',
  },
  danger: {
    badge: 'bg-tone-danger-subtle text-tone-danger-foreground',
    solid: 'bg-tone-danger',
    tile: 'border-tone-danger/45 bg-tone-danger-subtle/80',
    text: 'text-tone-danger-foreground',
  },
  neutral: {
    badge: 'bg-tone-neutral-subtle text-tone-neutral-foreground',
    solid: 'bg-tone-neutral',
    tile: 'border-tone-neutral/30 bg-tone-neutral-subtle/70',
    text: 'text-tone-neutral-foreground',
  },
};

export interface TableStatusBadgeProps
  extends React.HTMLAttributes<HTMLSpanElement> {
  status: TableStatus;
  size?: 'sm' | 'md';
}

export function TableStatusBadge({
  status,
  size = 'md',
  className,
  ...props
}: TableStatusBadgeProps) {
  const { label, tone, icon: Icon } = TABLE_STATUS_META[status];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full font-semibold',
        size === 'md' ? 'px-2.5 py-1 text-xs' : 'px-2 py-0.5 text-[11px]',
        TONE_CLASSES[tone].badge,
        className,
      )}
      {...props}
    >
      <Icon
        className={cn(
          'shrink-0',
          size === 'md' ? 'size-3.5' : 'size-3',
          status === TableStatus.NEEDS_BILL &&
            'motion-safe:animate-bell',
        )}
        aria-hidden
      />
      {label}
    </span>
  );
}
