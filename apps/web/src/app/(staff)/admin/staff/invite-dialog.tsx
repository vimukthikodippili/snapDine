"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import type { InviteCreatedResponse } from "@snapdine/types";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  NativeSelect,
  toast,
} from "@snapdine/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Copy, MailCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { FormAlert } from "@/components/form-bits";
import { ApiError, errorMessage } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";
import { STAFF_KEY } from "@/lib/staff/use-staff";

const schema = z.object({
  email: z.string().trim().min(1, "Enter their email").email("Enter a valid email address"),
  firstName: z.string().trim().max(60),
  role: z.enum(["WAITER", "KITCHEN", "RESTAURANT_ADMIN"]),
});
type Values = z.infer<typeof schema>;

export function CopyLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex gap-2">
      <Input readOnly value={url} className="h-10 font-mono text-xs" onFocus={(e) => e.target.select()} aria-label="Invitation link" />
      <Button
        type="button"
        variant="outline"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          } catch {
            toast.error("Couldn't copy — select the link and copy it manually.");
          }
        }}
      >
        {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}

export function InviteResult({ result }: { result: InviteCreatedResponse }) {
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3 rounded-xl bg-tone-success-subtle p-4 text-tone-success-foreground">
        <MailCheck className="mt-0.5 size-5 shrink-0" aria-hidden />
        <div className="text-sm">
          <p className="font-semibold">Invitation ready for {result.invite.email}</p>
          <p>
            {result.emailSent
              ? "We've emailed them a link to set their password. It works once and expires in 3 days."
              : "Share the link below with them — it works once and expires in 3 days."}
          </p>
        </div>
      </div>
      {result.inviteUrl && (
        <div className="space-y-2">
          <p className="text-sm font-medium">Invitation link</p>
          <CopyLink url={result.inviteUrl} />
          {!result.emailSent && (
            <p className="text-xs text-muted-foreground">Email delivery isn&apos;t set up yet, so send this link yourself.</p>
          )}
        </div>
      )}
    </div>
  );
}

export function InviteDialog({
  open,
  onOpenChange,
  canInviteAdmins,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canInviteAdmins: boolean;
}) {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [result, setResult] = useState<InviteCreatedResponse | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { email: "", firstName: "", role: "WAITER" },
  });

  useEffect(() => {
    if (open) {
      setResult(null);
      setFormError(null);
      reset({ email: "", firstName: "", role: "WAITER" });
    }
  }, [open, reset]);

  const onSubmit = handleSubmit(async ({ email, firstName, role }) => {
    setFormError(null);
    const admin = role === "RESTAURANT_ADMIN";
    try {
      const created = await authFetch<InviteCreatedResponse>(
        admin ? "/admin/staff/admins/invites" : "/admin/staff/invites",
        { method: "POST", body: { email, firstName: firstName || undefined, ...(admin ? {} : { role }) } },
      );
      setResult(created);
      void queryClient.invalidateQueries({ queryKey: STAFF_KEY });
    } catch (error) {
      if (error instanceof ApiError && (error.code === "EMAIL_ALREADY_IN_USE" || error.code === "INVITE_PENDING")) {
        setError("email", { message: error.message });
        return;
      }
      setFormError(errorMessage(error));
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{result ? "Invitation created" : "Invite a team member"}</DialogTitle>
          {!result && (
            <DialogDescription>They&apos;ll get a link to set their own password — you never handle it.</DialogDescription>
          )}
        </DialogHeader>
        {result ? (
          <>
            <InviteResult result={result} />
            <DialogFooter>
              <Button variant="outline" onClick={() => setResult(null)}>
                Invite another
              </Button>
              <Button onClick={() => onOpenChange(false)}>Done</Button>
            </DialogFooter>
          </>
        ) : (
          <form onSubmit={onSubmit} noValidate className="space-y-5">
            <FormField id="invite-email" label="Email" error={errors.email?.message}>
              <Input type="email" autoComplete="off" placeholder="name@example.com" autoFocus {...register("email")} />
            </FormField>
            <div className="grid gap-5 sm:grid-cols-2">
              <FormField id="invite-first-name" label="First name" hint="Optional" error={errors.firstName?.message}>
                <Input autoComplete="off" {...register("firstName")} />
              </FormField>
              <FormField id="invite-role" label="Role" error={errors.role?.message}>
                <NativeSelect {...register("role")}>
                  <option value="WAITER">Waiter</option>
                  <option value="KITCHEN">Kitchen</option>
                  {canInviteAdmins && <option value="RESTAURANT_ADMIN">Manager (admin)</option>}
                </NativeSelect>
              </FormField>
            </div>
            <FormAlert message={formError} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={isSubmitting}>
                Send invitation
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
