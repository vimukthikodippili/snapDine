import * as React from 'react';
import { cn } from '../lib/utils';

type Tone = 'default' | 'danger' | 'warning';

const ICON_TONE: Record<Tone, string> = {
  default: 'bg-primary/10 text-primary',
  danger: 'bg-tone-danger-subtle text-tone-danger-foreground',
  warning: 'bg-tone-warning-subtle text-tone-warning-foreground',
};

interface StateProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  icon?: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Buttons/links shown under the message (e.g. Retry, Go home). */
  action?: React.ReactNode;
  tone?: Tone;
}

function StateBlock({
  icon,
  title,
  description,
  action,
  tone = 'default',
  className,
  ...props
}: StateProps) {
  return (
    <div
      className={cn(
        'mx-auto flex max-w-md flex-col items-center gap-4 px-4 py-10 text-center animate-fade-in-up',
        className,
      )}
      {...props}
    >
      {icon && (
        <div
          className={cn(
            'flex size-14 items-center justify-center rounded-2xl [&_svg]:size-7',
            ICON_TONE[tone],
          )}
          aria-hidden
        >
          {icon}
        </div>
      )}
      <div className="space-y-2">
        <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
        {description && (
          <p className="text-balance text-muted-foreground">{description}</p>
        )}
      </div>
      {action && (
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          {action}
        </div>
      )}
    </div>
  );
}

// "Nothing here yet" — friendly, never an error.
export function EmptyState(props: StateProps) {
  return <StateBlock {...props} />;
}

// Something went wrong. Always say what happened in plain words and offer a
// next step; never show codes or stack traces to end users.
export function ErrorState({ tone = 'danger', ...props }: StateProps) {
  return <StateBlock role="alert" tone={tone} {...props} />;
}
