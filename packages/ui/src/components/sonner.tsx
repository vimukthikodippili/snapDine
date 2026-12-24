'use client';

import * as React from 'react';
import { Toaster as Sonner } from 'sonner';

type ToasterProps = React.ComponentProps<typeof Sonner>;

// The theme is passed in by the app (from next-themes), so this package
// doesn't depend on a specific theming library.
export function Toaster(props: ToasterProps) {
  return (
    <Sonner
      position="top-center"
      richColors
      closeButton
      toastOptions={{
        classNames: {
          toast: 'group rounded-xl border font-sans shadow-soft',
          description: 'text-muted-foreground',
        },
      }}
      {...props}
    />
  );
}

export { toast } from 'sonner';
