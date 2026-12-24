'use client';

import { ImagePlus, Loader2, Trash2, Upload } from 'lucide-react';
import * as React from 'react';
import { cn } from '../lib/utils';
import { Button } from './button';

const DEFAULT_ACCEPT = ['image/jpeg', 'image/png', 'image/webp'];

export interface ImageUploadProps {
  /** Current image URL (saved or just uploaded). */
  value: string | null;
  /** Called with a file that already passed the type/size checks. */
  onSelect: (file: File) => void;
  onRemove?: () => void;
  uploading?: boolean;
  /** 0–100 while uploading. */
  progress?: number;
  error?: string | null;
  maxBytes?: number;
  accept?: string[];
  aspect?: 'square' | 'wide';
  label?: string;
  className?: string;
  id?: string;
}

// Drag & drop / click-to-pick image field with an instant local preview,
// progress, and plain-language errors. It only *selects* files — the app
// decides how to upload (signed ticket → storage), keeping this reusable.
export function ImageUpload({
  value,
  onSelect,
  onRemove,
  uploading,
  progress,
  error,
  maxBytes = 5 * 1024 * 1024,
  accept = DEFAULT_ACCEPT,
  aspect = 'wide',
  label = 'Photo',
  className,
  id,
}: ImageUploadProps) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = React.useState(false);
  const [localError, setLocalError] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<string | null>(null);

  // Revoke object URLs we created, to avoid leaking memory.
  React.useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);
  // Once the saved value changes (upload finished/removed), drop the preview.
  React.useEffect(() => setPreview(null), [value]);

  const pick = (file: File | undefined) => {
    if (!file) return;
    if (!accept.includes(file.type)) {
      setLocalError('Please choose a JPG, PNG or WebP image.');
      return;
    }
    if (file.size > maxBytes) {
      setLocalError(`That image is too large — the limit is ${Math.round(maxBytes / 1024 / 1024)} MB.`);
      return;
    }
    setLocalError(null);
    setPreview(URL.createObjectURL(file));
    onSelect(file);
  };

  const shown = preview ?? value;
  const message = localError ?? error;

  return (
    <div className={cn('space-y-2', className)}>
      <div
        role="button"
        tabIndex={0}
        aria-label={shown ? `Change ${label.toLowerCase()}` : `Upload ${label.toLowerCase()}`}
        aria-describedby={message ? `${id ?? 'image'}-error` : undefined}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          pick(e.dataTransfer.files?.[0]);
        }}
        className={cn(
          'group relative flex cursor-pointer items-center justify-center overflow-hidden rounded-xl border-2 border-dashed bg-muted/40 transition-colors',
          'hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          aspect === 'square' ? 'aspect-square w-32' : 'aspect-[16/10] w-full',
          dragging && 'border-primary bg-primary/5',
          message && 'border-destructive',
        )}
      >
        {shown ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element -- arbitrary storage/blob URLs */}
            <img src={shown} alt="" className="size-full object-cover" />
            <span className="absolute inset-0 flex items-center justify-center gap-2 bg-black/50 text-sm font-semibold text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
              <Upload className="size-4" /> Replace
            </span>
          </>
        ) : (
          <span className="flex flex-col items-center gap-2 p-4 text-center text-sm text-muted-foreground">
            <ImagePlus className="size-7" aria-hidden />
            <span>
              <span className="font-semibold text-primary">Click to upload</span>
              {aspect === 'wide' && ' or drag & drop'}
            </span>
            {aspect === 'wide' && <span className="text-xs">JPG, PNG or WebP · up to {Math.round(maxBytes / 1024 / 1024)} MB</span>}
          </span>
        )}

        {uploading && (
          <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/80 text-sm font-medium">
            <Loader2 className="size-5 animate-spin" aria-hidden />
            Uploading{typeof progress === 'number' ? ` ${progress}%` : '…'}
            {typeof progress === 'number' && (
              <span className="h-1.5 w-2/3 overflow-hidden rounded-full bg-muted">
                <span className="block h-full bg-primary transition-[width]" style={{ width: `${progress}%` }} />
              </span>
            )}
          </span>
        )}
      </div>

      <input
        ref={inputRef}
        id={id}
        type="file"
        accept={accept.join(',')}
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          pick(e.target.files?.[0]);
          e.target.value = ''; // allow re-picking the same file
        }}
      />

      <div className="flex items-center justify-between gap-2">
        {message ? (
          <p id={`${id ?? 'image'}-error`} role="alert" className="text-sm text-destructive">
            {message}
          </p>
        ) : (
          <span />
        )}
        {value && onRemove && !uploading && (
          <Button type="button" variant="ghost" size="sm" onClick={onRemove} className="text-muted-foreground">
            <Trash2 /> Remove
          </Button>
        )}
      </div>
    </div>
  );
}
