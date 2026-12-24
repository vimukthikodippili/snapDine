"use client";

import type { FloorTable } from "@snapdine/types";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  toast,
} from "@snapdine/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Copy, Download, QrCode, RefreshCw } from "lucide-react";
import { FormAlert } from "@/components/form-bits";
import { errorMessage } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";
import { FLOOR_KEY } from "@/lib/tables/floor-cache";

interface GeneratedQr {
  orderUrl: string;
  qrImageDataUrl: string;
  issuedAt: string;
  expiresAt: string;
}

const dateTime = (iso: string) =>
  new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

// Opening this never rotates the code — only the explicit button does, with
// a warning when a code already exists, so looking can't break printed QRs.
export function QrDialog({ table, onClose }: { table: FloorTable | null; onClose: () => void }) {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const generate = useMutation({
    mutationFn: (tableId: string) =>
      authFetch<GeneratedQr>(`/admin/tables/${tableId}/qr`, { method: "POST" }),
    onSuccess: (qr, tableId) => {
      queryClient.setQueryData<FloorTable[]>(FLOOR_KEY, (tables) =>
        tables?.map((t) => (t.id === tableId ? { ...t, qrIssuedAt: qr.issuedAt } : t)),
      );
    },
  });

  const close = () => {
    generate.reset();
    onClose();
  };

  const copyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link copied");
    } catch {
      toast.error("Couldn't copy — select the link and copy it manually.");
    }
  };

  const qr = generate.data;
  const hasExisting = !!table?.qrIssuedAt;

  return (
    <Dialog open={!!table} onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>QR code · Table {table?.label}</DialogTitle>
          <DialogDescription>Guests scan this code to open the menu for this table.</DialogDescription>
        </DialogHeader>

        {qr ? (
          <div className="space-y-4">
            {/* eslint-disable-next-line @next/next/no-img-element -- data: URL from the API */}
            <img
              src={qr.qrImageDataUrl}
              alt={`QR code for table ${table?.label}`}
              className="mx-auto aspect-square w-full max-w-64 rounded-xl border bg-white p-2"
            />
            <p className="text-center text-sm text-muted-foreground">
              Valid until <span className="font-medium text-foreground">{dateTime(qr.expiresAt)}</span>
            </p>
            <div className="grid grid-cols-2 gap-3">
              <Button asChild variant="outline">
                <a href={qr.qrImageDataUrl} download={`snapdine-table-${table?.label}.png`}>
                  <Download /> Download
                </a>
              </Button>
              <Button variant="outline" onClick={() => copyLink(qr.orderUrl)}>
                <Copy /> Copy link
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {hasExisting ? (
              <div className="flex gap-3 rounded-lg bg-tone-warning-subtle p-3.5 text-sm text-tone-warning-foreground">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                <p>
                  The current code was issued {dateTime(table!.qrIssuedAt!)}. Generating a new one{" "}
                  <strong>immediately deactivates</strong> the old code — guests holding it will be
                  asked to rescan.
                </p>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                This table doesn&apos;t have a QR code yet. Codes stay valid for 24 hours and can be
                regenerated at any time.
              </p>
            )}
            <FormAlert message={generate.isError ? errorMessage(generate.error) : null} />
          </div>
        )}

        <DialogFooter>
          {qr ? (
            <Button onClick={close}>Done</Button>
          ) : (
            <>
              <Button variant="outline" onClick={close}>
                Cancel
              </Button>
              <Button loading={generate.isPending} onClick={() => table && generate.mutate(table.id)}>
                {hasExisting ? <RefreshCw /> : <QrCode />}
                {hasExisting ? "Generate new code" : "Generate code"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
