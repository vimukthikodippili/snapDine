"use client";

import type { InviteCreatedResponse, PendingInvite, StaffMember } from "@snapdine/types";
import {
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  ElapsedTime,
  ErrorState,
  PageHeader,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast,
  type ColumnDef,
} from "@snapdine/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownToLine,
  ChefHat,
  Crown,
  LayoutGrid,
  MailPlus,
  MoreHorizontal,
  NotebookPen,
  Power,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { errorMessage } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";
import { memberName, STAFF_KEY, useStaffOverview } from "@/lib/staff/use-staff";
import { useLiveFloor } from "@/lib/tables/use-live-floor";
import { AssignTablesDialog } from "./assign-tables-dialog";
import { InviteDialog, InviteResult } from "./invite-dialog";

const ROLE_BADGE: Record<string, { label: string; icon: typeof NotebookPen; variant: "secondary" | "warning" | "neutral" }> = {
  WAITER: { label: "Waiter", icon: NotebookPen, variant: "secondary" },
  KITCHEN: { label: "Kitchen", icon: ChefHat, variant: "warning" },
  RESTAURANT_ADMIN: { label: "Manager", icon: ShieldCheck, variant: "neutral" },
};

function RoleBadge({ member }: { member: Pick<StaffMember, "role" | "isOwner"> }) {
  if (member.isOwner) {
    return (
      <Badge variant="default" className="gap-1">
        <Crown className="size-3" aria-hidden /> Owner
      </Badge>
    );
  }
  const meta = ROLE_BADGE[member.role] ?? ROLE_BADGE.WAITER;
  const Icon = meta.icon;
  return (
    <Badge variant={meta.variant} className="gap-1">
      <Icon className="size-3" aria-hidden /> {meta.label}
    </Badge>
  );
}

function PersonCell({ member }: { member: StaffMember }) {
  return (
    <div className="flex items-center gap-3">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-bold text-primary">
        {(member.firstName?.[0] ?? member.email[0]).toUpperCase()}
      </span>
      <div className="min-w-0">
        <p className="truncate font-semibold">{memberName(member)}</p>
        <p className="truncate text-xs text-muted-foreground">{member.email}</p>
      </div>
    </div>
  );
}

const joined = (iso: string) => new Date(iso).toLocaleDateString([], { dateStyle: "medium" });

type PendingAction =
  | { kind: "remove"; member: StaffMember; admin: boolean }
  | { kind: "deactivate"; member: StaffMember; admin: boolean }
  | null;

export default function StaffPage() {
  const { user, authFetch } = useAuth();
  const queryClient = useQueryClient();
  const staff = useStaffOverview();
  const { tables } = useLiveFloor();
  const isOwner = !!user?.isOwner;
  const [inviting, setInviting] = useState(false);
  const [assigning, setAssigning] = useState<StaffMember | null>(null);
  const [pending, setPending] = useState<PendingAction>(null);
  const [resent, setResent] = useState<InviteCreatedResponse | null>(null);

  const members = staff.data?.members ?? [];
  const team = members.filter((m) => m.role !== "RESTAURANT_ADMIN");
  const admins = members.filter((m) => m.role === "RESTAURANT_ADMIN");
  const invites = staff.data?.invites ?? [];

  const refresh = () => queryClient.invalidateQueries({ queryKey: STAFF_KEY });
  const call = useMutation({
    mutationFn: (req: { path: string; method: "PATCH" | "DELETE" | "POST"; body?: unknown; success: string }) =>
      authFetch<unknown>(req.path, { method: req.method, body: req.body }),
    onSuccess: (result, req) => {
      toast.success(req.success);
      if (req.method === "POST" && result && typeof result === "object" && "invite" in result) {
        setResent(result as InviteCreatedResponse);
      }
      setPending(null);
      void refresh();
    },
    onError: (error) => toast.error("That didn't work", { description: errorMessage(error) }),
  });

  const memberColumns = useMemo(() => {
    const columns = (admin: boolean): ColumnDef<StaffMember, unknown>[] => [
      {
        id: "name",
        header: "Name",
        accessorFn: (m) => `${memberName(m)} ${m.email}`,
        cell: ({ row }) => <PersonCell member={row.original} />,
      },
      { id: "role", header: "Role", accessorFn: (m) => (m.isOwner ? "Owner" : m.role), cell: ({ row }) => <RoleBadge member={row.original} /> },
      {
        id: "status",
        header: "Status",
        accessorFn: (m) => (m.isActive ? "Active" : "Deactivated"),
        cell: ({ row }) =>
          row.original.isActive ? (
            <Badge variant="success">Active</Badge>
          ) : (
            <Badge variant="neutral">Deactivated</Badge>
          ),
      },
      {
        id: "shift",
        header: "Shift",
        accessorFn: (m) => m.onShiftSince ?? "",
        cell: ({ row }) =>
          row.original.onShiftSince ? (
            <Badge variant="success" className="gap-1">
              On shift · <ElapsedTime since={row.original.onShiftSince} />
            </Badge>
          ) : (
            <span className="text-muted-foreground">{row.original.role === "KITCHEN" ? "—" : "Off"}</span>
          ),
      },
      {
        id: "tables",
        header: "Tables",
        accessorFn: (m) => m.assignedTableCount,
        cell: ({ row }) => <span className="tabular-nums">{row.original.role === "KITCHEN" ? "—" : row.original.assignedTableCount}</span>,
      },
      { id: "joined", header: "Joined", accessorFn: (m) => m.createdAt, cell: ({ row }) => <span className="text-muted-foreground">{joined(row.original.createdAt)}</span> },
      {
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        enableSorting: false,
        size: 60,
        cell: ({ row }) => {
          const m = row.original;
          if (m.isOwner || m.id === user?.id) return null;
          const base = admin ? `/admin/staff/admins/${m.id}` : `/admin/staff/${m.id}`;
          return (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="size-8" aria-label={`Actions for ${memberName(m)}`}>
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                {m.role !== "KITCHEN" && (
                  <DropdownMenuItem onSelect={() => setAssigning(m)}>
                    <LayoutGrid /> Assign tables
                  </DropdownMenuItem>
                )}
                {admin ? (
                  <DropdownMenuItem
                    onSelect={() => call.mutate({ path: base, method: "PATCH", body: { role: "WAITER" }, success: `${memberName(m)} is now a waiter` })}
                  >
                    <ArrowDownToLine /> Demote to waiter
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem
                    onSelect={() => {
                      const role = m.role === "WAITER" ? "KITCHEN" : "WAITER";
                      call.mutate({ path: base, method: "PATCH", body: { role }, success: `${memberName(m)} moved to ${role === "KITCHEN" ? "kitchen" : "floor"}` });
                    }}
                  >
                    {m.role === "WAITER" ? <ChefHat /> : <NotebookPen />}
                    {m.role === "WAITER" ? "Move to kitchen" : "Move to floor (waiter)"}
                  </DropdownMenuItem>
                )}
                {m.isActive ? (
                  <DropdownMenuItem onSelect={() => setPending({ kind: "deactivate", member: m, admin })}>
                    <Power /> Deactivate
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem
                    onSelect={() => call.mutate({ path: base, method: "PATCH", body: { isActive: true }, success: `${memberName(m)} reactivated` })}
                  >
                    <Power /> Reactivate
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setPending({ kind: "remove", member: m, admin })} className="text-destructive focus:text-destructive">
                  <Trash2 /> Remove from team
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          );
        },
      },
    ];
    return { team: columns(false), admins: columns(true) };
  }, [call, user?.id]);

  const inviteColumns = useMemo<ColumnDef<PendingInvite, unknown>[]>(
    () => [
      {
        id: "email",
        header: "Invited",
        accessorFn: (i) => `${i.email} ${i.firstName ?? ""}`,
        cell: ({ row }) => (
          <div>
            <p className="font-semibold">{row.original.firstName ?? row.original.email}</p>
            {row.original.firstName && <p className="text-xs text-muted-foreground">{row.original.email}</p>}
          </div>
        ),
      },
      { id: "role", header: "Role", accessorFn: (i) => i.role, cell: ({ row }) => <RoleBadge member={{ role: row.original.role, isOwner: false }} /> },
      { id: "by", header: "Invited by", accessorFn: (i) => i.invitedBy ?? "", cell: ({ row }) => row.original.invitedBy ?? "—" },
      {
        id: "expires",
        header: "Expires",
        accessorFn: (i) => i.expiresAt,
        cell: ({ row }) =>
          Date.parse(row.original.expiresAt) < Date.now() ? (
            <Badge variant="danger">Expired</Badge>
          ) : (
            <span className="text-muted-foreground">{joined(row.original.expiresAt)}</span>
          ),
      },
      {
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        enableSorting: false,
        size: 200,
        cell: ({ row }) => {
          const i = row.original;
          const admin = i.role === "RESTAURANT_ADMIN";
          if (admin && !isOwner) return <span className="text-xs text-muted-foreground">Owner manages</span>;
          const base = admin ? `/admin/staff/admins/invites/${i.id}` : `/admin/staff/invites/${i.id}`;
          return (
            <div className="flex justify-end gap-1">
              <Button variant="ghost" size="sm" onClick={() => call.mutate({ path: `${base}/resend`, method: "POST", success: `New invitation sent to ${i.email}` })}>
                <RefreshCw /> Resend
              </Button>
              <Button variant="ghost" size="sm" className="text-destructive" onClick={() => call.mutate({ path: base, method: "DELETE", success: "Invitation withdrawn" })}>
                <X /> Withdraw
              </Button>
            </div>
          );
        },
      },
    ],
    [call, isOwner],
  );

  if (staff.isError) {
    return (
      <ErrorState
        title="Couldn't load your team"
        description={errorMessage(staff.error)}
        action={<Button onClick={() => staff.refetch()}>Try again</Button>}
      />
    );
  }

  const confirmPath = pending ? (pending.admin ? `/admin/staff/admins/${pending.member.id}` : `/admin/staff/${pending.member.id}`) : "";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Staff"
        description="Invite your team, give waiters their tables, and control who can do what."
        actions={
          <Button onClick={() => setInviting(true)}>
            <UserPlus /> Invite staff
          </Button>
        }
      />

      <Tabs defaultValue="team">
        <TabsList aria-label="Staff views">
          <TabsTrigger value="team">Team {staff.data && <span className="tabular-nums opacity-60">{team.length}</span>}</TabsTrigger>
          {isOwner && (
            <TabsTrigger value="admins">
              Admins <span className="tabular-nums opacity-60">{admins.length}</span>
            </TabsTrigger>
          )}
          <TabsTrigger value="invites">
            Pending invites {invites.length > 0 && <Badge variant="default" className="px-1.5 py-0 text-[10px]">{invites.length}</Badge>}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="team">
          <DataTable
            columns={memberColumns.team}
            data={team}
            getRowId={(m) => m.id}
            loading={staff.isPending}
            searchPlaceholder="Search the team…"
            initialSorting={[{ id: "name", desc: false }]}
            empty={
              <span className="inline-flex flex-col items-center gap-3">
                No waiters or kitchen staff yet.
                <Button size="sm" onClick={() => setInviting(true)}>
                  <MailPlus /> Send the first invitation
                </Button>
              </span>
            }
          />
        </TabsContent>

        {isOwner && (
          <TabsContent value="admins" className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Managers run the restaurant day to day. Only you, the owner, can add, demote or remove them — and nobody can change the owner account.
            </p>
            <DataTable columns={memberColumns.admins} data={admins} getRowId={(m) => m.id} loading={staff.isPending} />
          </TabsContent>
        )}

        <TabsContent value="invites">
          <DataTable
            columns={inviteColumns}
            data={invites}
            getRowId={(i) => i.id}
            loading={staff.isPending}
            empty="No pending invitations."
          />
        </TabsContent>
      </Tabs>

      <InviteDialog open={inviting} onOpenChange={setInviting} canInviteAdmins={isOwner} />
      <AssignTablesDialog member={assigning} tables={tables} onClose={() => setAssigning(null)} />

      <Dialog open={!!resent} onOpenChange={(open) => !open && setResent(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New invitation link</DialogTitle>
          </DialogHeader>
          {resent && <InviteResult result={resent} />}
          <DialogFooter>
            <Button onClick={() => setResent(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {pending && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setPending(null)}
          title={
            pending.kind === "remove"
              ? `Remove ${memberName(pending.member)} from the team?`
              : `Deactivate ${memberName(pending.member)}?`
          }
          description={
            pending.kind === "remove"
              ? "Their account is deleted and they're signed out everywhere. Their tables become unassigned. This can't be undone — invite them again if needed."
              : "They're signed out everywhere and can't sign in until you reactivate them. Their history and table assignments are kept."
          }
          confirmLabel={pending.kind === "remove" ? "Remove" : "Deactivate"}
          destructive
          loading={call.isPending}
          onConfirm={() =>
            call.mutate(
              pending.kind === "remove"
                ? { path: confirmPath, method: "DELETE", success: `${memberName(pending.member)} removed` }
                : { path: confirmPath, method: "PATCH", body: { isActive: false }, success: `${memberName(pending.member)} deactivated` },
            )
          }
        />
      )}
    </div>
  );
}
