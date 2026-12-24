"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Button, FormField, Input, cn } from "@snapdine/ui";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm, type FieldPath } from "react-hook-form";
import { z } from "zod";
import { FormAlert, PasswordInput } from "@/components/form-bits";
import { ApiError, errorMessage } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";

// Field names deliberately match the API DTO paths (restaurant.name,
// owner.email, ...) so server-side validation details map 1:1 onto fields.
const schema = z.object({
  restaurant: z.object({
    name: z.string().trim().min(1, "Enter your restaurant's name").max(100),
    addressLine1: z.string().trim().min(1, "Enter the street address").max(200),
    city: z.string().trim().min(1, "Enter the city").max(100),
    postalCode: z.string().trim().max(20).optional(),
  }),
  owner: z.object({
    firstName: z.string().trim().min(1, "Enter your first name").max(60),
    lastName: z.string().trim().min(1, "Enter your last name").max(60),
    email: z.string().trim().min(1, "Enter your email").email("Enter a valid email address"),
    password: z
      .string()
      .min(8, "Use at least 8 characters")
      .max(72, "Use at most 72 characters")
      .regex(/(?=.*[A-Za-z])(?=.*\d)/, "Include at least one letter and one number"),
  }),
});
type RegisterValues = z.infer<typeof schema>;

const STEPS = [
  {
    title: "Your restaurant",
    description: "Tell us where guests will be scanning.",
    fields: [
      "restaurant.name",
      "restaurant.addressLine1",
      "restaurant.city",
      "restaurant.postalCode",
    ],
  },
  {
    title: "Your owner account",
    description: "You'll be the owner — the only one who can manage billing.",
    fields: ["owner.firstName", "owner.lastName", "owner.email", "owner.password"],
  },
] as const satisfies ReadonlyArray<{
  title: string;
  description: string;
  fields: ReadonlyArray<FieldPath<RegisterValues>>;
}>;

function Stepper({ step }: { step: number }) {
  return (
    <ol className="flex items-center gap-3" aria-label="Registration progress">
      {STEPS.map((s, index) => {
        const done = index < step;
        const current = index === step;
        return (
          <li key={s.title} className="flex flex-1 items-center gap-3">
            <span
              aria-current={current ? "step" : undefined}
              className={cn(
                "flex size-8 shrink-0 items-center justify-center rounded-full border-2 text-sm font-semibold transition-colors",
                done && "border-primary bg-primary text-primary-foreground",
                current && "border-primary text-primary",
                !done && !current && "border-border text-muted-foreground",
              )}
            >
              {done ? <Check className="size-4" aria-hidden /> : index + 1}
            </span>
            <span
              className={cn(
                "hidden text-sm font-medium sm:inline",
                !current && "text-muted-foreground",
              )}
            >
              {s.title}
            </span>
            {index < STEPS.length - 1 && <span className="h-px flex-1 bg-border" />}
          </li>
        );
      })}
    </ol>
  );
}

export function RegisterForm() {
  const { register: registerAccount } = useAuth();
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    trigger,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<RegisterValues>({
    resolver: zodResolver(schema),
    mode: "onTouched",
  });

  const next = async () => {
    if (await trigger([...STEPS[0].fields])) setStep(1);
  };

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await registerAccount({
        ...values,
        restaurant: {
          ...values.restaurant,
          postalCode: values.restaurant.postalCode || undefined,
        },
      });
      router.replace("/dashboard?welcome=1");
    } catch (error) {
      if (!(error instanceof ApiError)) {
        setFormError(errorMessage(error));
        return;
      }
      const fieldErrors = error.fieldErrors();
      // EMAIL_ALREADY_IN_USE carries `field: "email"`; it belongs to owner.email.
      if (error.code === "EMAIL_ALREADY_IN_USE") {
        fieldErrors["owner.email"] = error.message;
        delete fieldErrors.email;
      }
      const known = Object.entries(fieldErrors).filter(([field]) =>
        STEPS.some((s) => (s.fields as readonly string[]).includes(field)),
      );
      if (!known.length) {
        setFormError(error.message);
        return;
      }
      for (const [field, message] of known) {
        setError(field as FieldPath<RegisterValues>, { message });
      }
      // Jump back to the step that has the problem.
      if (known.some(([field]) => field.startsWith("restaurant."))) setStep(0);
    }
  });

  const current = STEPS[step];

  return (
    <div className="space-y-8">
      <Stepper step={step} />
      <div className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight">{current.title}</h1>
        <p className="text-muted-foreground">{current.description}</p>
      </div>

      <form onSubmit={onSubmit} noValidate className="space-y-5">
        {/* Both steps stay mounted so values survive going back and forth. */}
        <div className={cn("space-y-5", step !== 0 && "hidden")}>
          <FormField id="restaurant-name" label="Restaurant name" error={errors.restaurant?.name?.message}>
            <Input autoComplete="organization" placeholder="The Green Bistro" {...register("restaurant.name")} />
          </FormField>
          <FormField id="restaurant-address" label="Street address" error={errors.restaurant?.addressLine1?.message}>
            <Input autoComplete="address-line1" placeholder="12 Market Street" {...register("restaurant.addressLine1")} />
          </FormField>
          <div className="grid gap-5 sm:grid-cols-2">
            <FormField id="restaurant-city" label="City" error={errors.restaurant?.city?.message}>
              <Input autoComplete="address-level2" {...register("restaurant.city")} />
            </FormField>
            <FormField
              id="restaurant-postal"
              label="Postal code"
              hint="Optional"
              error={errors.restaurant?.postalCode?.message}
            >
              <Input autoComplete="postal-code" {...register("restaurant.postalCode")} />
            </FormField>
          </div>
          <Button type="button" size="lg" className="w-full" onClick={next}>
            Continue <ArrowRight />
          </Button>
        </div>

        <div className={cn("space-y-5", step !== 1 && "hidden")}>
          <div className="grid gap-5 sm:grid-cols-2">
            <FormField id="owner-first" label="First name" error={errors.owner?.firstName?.message}>
              <Input autoComplete="given-name" {...register("owner.firstName")} />
            </FormField>
            <FormField id="owner-last" label="Last name" error={errors.owner?.lastName?.message}>
              <Input autoComplete="family-name" {...register("owner.lastName")} />
            </FormField>
          </div>
          <FormField id="owner-email" label="Work email" error={errors.owner?.email?.message}>
            <Input type="email" autoComplete="email" inputMode="email" {...register("owner.email")} />
          </FormField>
          <FormField
            id="owner-password"
            label="Password"
            hint="At least 8 characters, with a letter and a number."
            error={errors.owner?.password?.message}
          >
            <PasswordInput autoComplete="new-password" {...register("owner.password")} />
          </FormField>

          <FormAlert message={formError} />

          <div className="flex flex-col-reverse gap-3 sm:flex-row">
            <Button
              type="button"
              variant="outline"
              size="lg"
              onClick={() => setStep(0)}
              disabled={isSubmitting}
            >
              <ArrowLeft /> Back
            </Button>
            <Button type="submit" size="lg" className="flex-1" loading={isSubmitting}>
              {isSubmitting ? "Creating your restaurant…" : "Create restaurant"}
            </Button>
          </div>
        </div>
      </form>

      <p className="text-center text-sm text-muted-foreground">
        Already have an account?{" "}
        <Link href="/login" className="font-semibold text-primary hover:underline">
          Sign in
        </Link>
      </p>
    </div>
  );
}
