"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import type { InvitePreview } from "@snapdine/types";
import { Button, ErrorState, FormField, Input, Logo, Skeleton } from "@snapdine/ui";
import { useQuery } from "@tanstack/react-query";
import { CalendarX2, Link2Off, UserRoundCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { FormAlert, PasswordInput } from "@/components/form-bits";
import { homeFor } from "@/components/staff/staff-nav";
import { ThemeToggle } from "@/components/theme-toggle";
import { ApiError, apiFetch, errorMessage } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";

const ROLE_LABEL: Record<string, string> = {
  RESTAURANT_ADMIN: "a manager",
  WAITER: "a waiter",
  KITCHEN: "kitchen staff",
};

const schema = z.object({
  firstName: z.string().trim().min(1, "Enter your first name").max(60),
  lastName: z.string().trim().min(1, "Enter your last name").max(60),
  password: z
    .string()
    .min(8, "Use at least 8 characters")
    .max(72, "Use at most 72 characters")
    .regex(/(?=.*[A-Za-z])(?=.*\d)/, "Include at least one letter and one number"),
});
type Values = z.infer<typeof schema>;

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-brand-glow">
      <header className="flex h-16 items-center justify-between px-4 sm:px-6">
        <Link href="/" aria-label="SnapDine home">
          <Logo />
        </Link>
        <ThemeToggle />
      </header>
      <main className="flex flex-1 items-center justify-center px-4 pb-16">
        <div className="w-full max-w-md">{children}</div>
      </main>
    </div>
  );
}

function InviteForm({ token, invite }: { token: string; invite: InvitePreview }) {
  const { acceptInvite } = useAuth();
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { firstName: invite.firstName ?? "", lastName: "", password: "" },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const user = await acceptInvite(token, values);
      router.replace(homeFor(user));
    } catch (error) {
      if (error instanceof ApiError && error.code === "VALIDATION_FAILED") {
        for (const [field, message] of Object.entries(error.fieldErrors())) {
          if (field === "firstName" || field === "lastName" || field === "password") setError(field, { message });
        }
        return;
      }
      setFormError(errorMessage(error));
    }
  });

  return (
    <div className="space-y-8 rounded-2xl border bg-card p-6 shadow-soft sm:p-8 animate-fade-in-up">
      <div className="flex items-center gap-4">
        <span className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-primary text-xl font-bold text-primary-foreground">
          {invite.restaurant.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- storage URL
            <img src={invite.restaurant.logoUrl} alt="" className="size-full object-cover" />
          ) : (
            invite.restaurant.name[0]?.toUpperCase()
          )}
        </span>
        <div>
          <p className="text-sm text-muted-foreground">You&apos;re invited to join</p>
          <h1 className="text-2xl font-bold tracking-tight">{invite.restaurant.name}</h1>
          <p className="text-sm text-muted-foreground">as {ROLE_LABEL[invite.role] ?? "a team member"}</p>
        </div>
      </div>

      <form onSubmit={onSubmit} noValidate className="space-y-5">
        <FormField id="invite-email" label="Email" hint="Your sign-in email — set by your manager.">
          <Input value={invite.email} readOnly disabled />
        </FormField>
        <div className="grid gap-5 sm:grid-cols-2">
          <FormField id="invite-first" label="First name" error={errors.firstName?.message}>
            <Input autoComplete="given-name" {...register("firstName")} />
          </FormField>
          <FormField id="invite-last" label="Last name" error={errors.lastName?.message}>
            <Input autoComplete="family-name" {...register("lastName")} />
          </FormField>
        </div>
        <FormField
          id="invite-password"
          label="Create a password"
          hint="At least 8 characters, with a letter and a number."
          error={errors.password?.message}
        >
          <PasswordInput autoComplete="new-password" {...register("password")} />
        </FormField>
        <FormAlert message={formError} />
        <Button type="submit" size="lg" className="w-full" loading={isSubmitting}>
          <UserRoundCheck /> Join the team
        </Button>
      </form>
    </div>
  );
}

export function AcceptInvite({ token }: { token: string }) {
  const preview = useQuery({
    queryKey: ["invite", token],
    queryFn: () => apiFetch<InvitePreview>(`/auth/invites/${encodeURIComponent(token)}`),
    retry: false,
  });

  if (preview.isPending) {
    return (
      <Shell>
        <Skeleton className="h-[30rem] w-full rounded-2xl" aria-label="Loading invitation" />
      </Shell>
    );
  }

  if (preview.isError) {
    const code = preview.error instanceof ApiError ? preview.error.code : "UNKNOWN";
    return (
      <Shell>
        {code === "INVITE_EXPIRED" ? (
          <ErrorState
            tone="warning"
            icon={<CalendarX2 />}
            title="This invitation has expired"
            description="Invitations are valid for 3 days. Ask your manager to send you a new one."
          />
        ) : code === "INVITE_INVALID" ? (
          <ErrorState
            tone="warning"
            icon={<Link2Off />}
            title="This link is no longer valid"
            description="It may have been used already or withdrawn. If you've already joined, just sign in."
            action={
              <Button asChild>
                <Link href="/login">Sign in</Link>
              </Button>
            }
          />
        ) : (
          <ErrorState
            title="We couldn't load your invitation"
            description={errorMessage(preview.error)}
            action={<Button onClick={() => preview.refetch()}>Try again</Button>}
          />
        )}
      </Shell>
    );
  }

  return (
    <Shell>
      <InviteForm token={token} invite={preview.data} />
    </Shell>
  );
}
