import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

// Standard shadcn/ui class-merging helper, shared so every generated
// component (in this package or copied into an app) uses the same utility.
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
