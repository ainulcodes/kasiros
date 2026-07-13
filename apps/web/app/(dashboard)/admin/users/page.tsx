'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Check, Copy, KeyRound, Pencil, Power, Trash2 } from 'lucide-react';
import { useApi } from '@/lib/queries';
import { apiCall, ApiCallError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

type User = {
  id: string;
  email: string | null;
  display_name: string | null;
  external_id: string;
  status: 'invited' | 'active' | 'disabled';
  roles: string[];
  outlets: string[];
};
type Outlet = { id: string; code: string; name: string };

const ROLE_HINTS: Record<string, string> = {
  OWNER: 'Full access, can grant any role',
  ADMIN: 'Manage everything except billing/owner',
  SUPERVISOR: 'POS shifts + voids + refunds',
  KASIR: 'POS terminal only',
  INVENTORY: 'Stock + products + procurement',
  FINANCE: 'Reports + manual journals + close + tax'
};

function CopyButton({ value, label }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          /* clipboard blocked */
        }
      }}
      title={label ?? 'Copy'}
      className="group inline-flex items-center gap-1 text-xs hover:text-foreground"
    >
      {label && <span className="text-muted-foreground">{label}</span>}
      {copied ? (
        <Check className="h-3 w-3 text-green-600" />
      ) : (
        <Copy className="h-3 w-3 opacity-50 group-hover:opacity-100" />
      )}
    </button>
  );
}

function RoleChip({
  role,
  selected,
  onToggle
}: {
  role: string;
  selected: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      title={ROLE_HINTS[role] ?? role}
      className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
        selected
          ? 'border-primary bg-primary text-primary-foreground'
          : 'bg-background hover:bg-accent'
      }`}
    >
      {role}
    </button>
  );
}

export default function UsersPage() {
  const { token, meta } = useAuth();
  const list = useApi<{ data: User[] }>(token ? '/v1/admin/users' : null);
  const rolesCatalog = useApi<{ data: string[] }>(token ? '/v1/admin/users/roles' : null);
  const outletsApi = useApi<{ data: Outlet[] }>(token ? '/v1/pos/outlets' : null);

  const roleOptions = rolesCatalog.data?.data ?? [];
  const outlets = outletsApi.data?.data ?? [];

  // ── Invite form ──────────────────────────────────────────────────
  const [mode, setMode] = useState<'invite' | 'attach'>('invite');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [externalId, setExternalId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [selectedRoles, setSelectedRoles] = useState<string[]>(['KASIR']);
  const [selectedOutlets, setSelectedOutlets] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);
  const [createInfo, setCreateInfo] = useState<string | null>(null);

  const toggleSet = (
    setter: React.Dispatch<React.SetStateAction<string[]>>,
    value: string
  ) =>
    setter((prev) =>
      prev.includes(value) ? prev.filter((v) => v !== value) : [...prev, value]
    );

  function suggestPassword() {
    // 12 readable characters; plenty for an admin-set initial password.
    const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
    let out = '';
    const arr = new Uint8Array(12);
    crypto.getRandomValues(arr);
    for (const n of arr) out += chars[n % chars.length];
    setPassword(out);
  }

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    if (selectedRoles.length === 0) return;
    setSubmitting(true);
    setCreateErr(null);
    setCreateInfo(null);
    try {
      const body: Record<string, unknown> = {
        mode,
        display_name: displayName.trim() || undefined,
        roles: selectedRoles,
        outlets: selectedOutlets.length > 0 ? selectedOutlets : undefined
      };
      if (mode === 'invite') {
        body.email = email.trim();
        body.password = password;
      } else {
        body.external_id = externalId.trim();
      }
      await apiCall('/v1/admin/users', {
        method: 'POST',
        token: token ?? undefined,
        body
      });
      const banner =
        mode === 'invite'
          ? `Invited ${email.trim()} — share the password securely.`
          : `Attached ${externalId.trim()} to this workspace.`;
      setCreateInfo(banner);
      setEmail('');
      setPassword('');
      setExternalId('');
      setDisplayName('');
      setSelectedRoles(['KASIR']);
      setSelectedOutlets([]);
      list.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setCreateErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally {
      setSubmitting(false);
    }
  }

  // ── Per-row edit ─────────────────────────────────────────────────
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [editRoles, setEditRoles] = useState<string[]>([]);
  const [editOutlets, setEditOutlets] = useState<string[]>([]);
  const [editDisplay, setEditDisplay] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editErr, setEditErr] = useState<string | null>(null);
  const [editBusy, setEditBusy] = useState(false);

  useEffect(() => {
    if (!editingUser) return;
    setEditRoles(editingUser.roles);
    setEditOutlets(editingUser.outlets);
    setEditDisplay(editingUser.display_name ?? '');
    setEditEmail(editingUser.email ?? '');
    setEditErr(null);
  }, [editingUser]);

  async function saveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingUser) return;
    setEditBusy(true);
    setEditErr(null);
    try {
      await apiCall(`/v1/admin/users/${editingUser.id}`, {
        method: 'PATCH',
        token: token ?? undefined,
        body: {
          display_name: editDisplay.trim() || null,
          email: editEmail.trim() || null,
          roles: editRoles,
          outlets: editOutlets
        }
      });
      setEditingUser(null);
      list.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setEditErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally {
      setEditBusy(false);
    }
  }

  // ── Row actions ──────────────────────────────────────────────────
  const [rowErr, setRowErr] = useState<string | null>(null);
  const [resetLink, setResetLink] = useState<string | null>(null);

  async function onDisable(u: User) {
    if (!confirm(`Disable ${u.display_name ?? u.email ?? u.external_id}? They lose access immediately.`)) return;
    setRowErr(null);
    try {
      await apiCall(`/v1/admin/users/${u.id}`, { method: 'DELETE', token: token ?? undefined });
      list.reload();
    } catch (caught) {
      setRowErr((caught as ApiCallError).message);
    }
  }
  async function onEnable(u: User) {
    setRowErr(null);
    try {
      await apiCall(`/v1/admin/users/${u.id}/enable`, { method: 'POST', token: token ?? undefined });
      list.reload();
    } catch (caught) {
      setRowErr((caught as ApiCallError).message);
    }
  }
  async function onResetPassword(u: User) {
    setRowErr(null);
    setResetLink(null);
    try {
      const res = await apiCall<{ data: { reset_url: string; email: string } }>(
        `/v1/admin/users/${u.id}/reset-password`,
        { method: 'POST', token: token ?? undefined }
      );
      setResetLink(res.data.reset_url);
    } catch (caught) {
      setRowErr((caught as ApiCallError).message);
    }
  }

  const users = list.data?.data ?? [];
  const sorted = useMemo(
    () =>
      [...users].sort((a, b) => {
        if (a.status !== b.status) return a.status === 'disabled' ? 1 : -1;
        return (a.display_name ?? a.email ?? a.external_id).localeCompare(
          b.display_name ?? b.email ?? b.external_id
        );
      }),
    [users]
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Users</h1>
        <p className="text-sm text-muted-foreground">
          Add staff members, change their roles, or disable their access. Roles take effect on
          the very next request — no re-login needed.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Add a user</CardTitle>
          <CardDescription>
            Invite by email creates the login + password in one step (default). Attach is for the
            rare case where a user already has an auth_user record in another KasirOS workspace
            you want to grant them access here too.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex gap-2 text-xs">
            <button
              type="button"
              onClick={() => setMode('invite')}
              className={`rounded-md border px-3 py-1.5 font-medium ${
                mode === 'invite' ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-accent'
              }`}
            >
              Invite by email
            </button>
            <button
              type="button"
              onClick={() => setMode('attach')}
              className={`rounded-md border px-3 py-1.5 font-medium ${
                mode === 'attach' ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-accent'
              }`}
            >
              Attach existing identity
            </button>
          </div>

          <form onSubmit={onCreate} className="space-y-4">
            {mode === 'invite' ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="u-email">Email</Label>
                  <Input
                    id="u-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="kasir@warungkopisenja.id"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="u-pw" className="flex items-center justify-between">
                    Password
                    <button
                      type="button"
                      onClick={suggestPassword}
                      className="text-xs font-normal text-muted-foreground hover:text-foreground"
                    >
                      Suggest
                    </button>
                  </Label>
                  <Input
                    id="u-pw"
                    type="text"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="≥ 8 characters"
                    className="font-mono"
                    required
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="u-ext">External ID</Label>
                <Input
                  id="u-ext"
                  placeholder="auth_user.id from the other workspace"
                  value={externalId}
                  onChange={(e) => setExternalId(e.target.value)}
                  className="font-mono"
                  required
                />
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="u-name">Display name</Label>
              <Input
                id="u-name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="optional — shown in the UI"
              />
            </div>

            <div className="space-y-1.5">
              <Label>Roles</Label>
              <div className="flex flex-wrap gap-2">
                {roleOptions.map((r) => (
                  <RoleChip
                    key={r}
                    role={r}
                    selected={selectedRoles.includes(r)}
                    onToggle={() => toggleSet(setSelectedRoles, r)}
                  />
                ))}
              </div>
              {selectedRoles.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  {selectedRoles.map((r) => ROLE_HINTS[r] ?? r).join(' · ')}
                </p>
              )}
            </div>

            {outlets.length > 1 && (
              <div className="space-y-1.5">
                <Label>Outlet scope (optional)</Label>
                <div className="flex flex-wrap gap-2">
                  {outlets.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => toggleSet(setSelectedOutlets, o.id)}
                      className={`rounded-md border px-2.5 py-1 text-xs ${
                        selectedOutlets.includes(o.id)
                          ? 'border-primary bg-primary/10 text-primary'
                          : 'hover:bg-accent'
                      }`}
                    >
                      {o.code} — {o.name}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  Leave empty to give access to every outlet.
                </p>
              </div>
            )}

            {createInfo && (
              <p className="rounded-md border bg-secondary p-2 text-sm">{createInfo}</p>
            )}
            {createErr && (
              <p className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">{createErr}</p>
            )}

            <Button type="submit" disabled={submitting}>
              {submitting ? 'Adding…' : mode === 'invite' ? 'Invite user' : 'Attach user'}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">All users ({sorted.length})</CardTitle>
          <CardDescription>
            Click <strong>Edit</strong> to change roles or outlet scope. Resetting a password
            generates a one-hour link you can share securely.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {rowErr && (
            <p className="mb-3 rounded-md bg-destructive/10 p-2 text-sm text-destructive">
              {rowErr}
            </p>
          )}
          {resetLink && (
            <div className="mb-3 rounded-md border border-amber-500/50 bg-amber-50 p-3 text-sm dark:bg-amber-950/40">
              <div className="mb-1 font-medium">Password reset link generated (expires in 1 hour)</div>
              <div className="flex items-center gap-2 break-all font-mono text-xs">
                <span className="flex-1">{resetLink}</span>
                <CopyButton value={resetLink} label="Copy" />
              </div>
              <button
                type="button"
                onClick={() => setResetLink(null)}
                className="mt-2 text-xs text-muted-foreground hover:text-foreground"
              >
                Dismiss
              </button>
            </div>
          )}

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Roles</TableHead>
                <TableHead>Outlets</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorted.map((u) => {
                const isMe = meta?.sub === u.external_id;
                return (
                  <TableRow key={u.id} className={u.status === 'disabled' ? 'opacity-60' : ''}>
                    <TableCell className="font-medium">
                      <div className="flex items-center gap-2">
                        <span>{u.display_name ?? '—'}</span>
                        {isMe && (
                          <Badge variant="outline" className="text-[10px]">
                            you
                          </Badge>
                        )}
                      </div>
                      <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                        {u.external_id.slice(0, 12)}…
                      </div>
                    </TableCell>
                    <TableCell className="text-sm">{u.email ?? '—'}</TableCell>
                    <TableCell className="space-x-1">
                      {u.roles.map((r) => (
                        <Badge key={r} variant="secondary" className="font-mono text-[10px]">
                          {r}
                        </Badge>
                      ))}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {u.outlets.length === 0
                        ? 'all'
                        : `${u.outlets.length} outlet${u.outlets.length > 1 ? 's' : ''}`}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          u.status === 'active'
                            ? 'secondary'
                            : u.status === 'disabled'
                              ? 'destructive'
                              : 'outline'
                        }
                      >
                        {u.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="space-x-1 text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setEditingUser(u)}
                        title="Edit roles, outlets, name, email"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      {u.email && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => onResetPassword(u)}
                          title="Mint a one-hour password-reset link"
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      {!isMe && u.status === 'active' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => onDisable(u)}
                          title="Disable access"
                          className="text-destructive hover:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      {u.status === 'disabled' && (
                        <Button size="sm" variant="ghost" onClick={() => onEnable(u)} title="Re-enable">
                          <Power className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
              {sorted.length === 0 && !list.loading && (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-sm text-muted-foreground">
                    No users yet.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {editingUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur"
          onClick={() => !editBusy && setEditingUser(null)}
        >
          <Card className="w-full max-w-lg" onClick={(e) => e.stopPropagation()}>
            <CardHeader>
              <CardTitle className="text-base">
                Edit {editingUser.display_name ?? editingUser.email ?? 'user'}
              </CardTitle>
              <CardDescription>
                Roles and outlet scope take effect immediately on the user&apos;s next request.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={saveEdit} className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="e-name">Display name</Label>
                    <Input id="e-name" value={editDisplay} onChange={(e) => setEditDisplay(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="e-email">Email</Label>
                    <Input
                      id="e-email"
                      type="email"
                      value={editEmail}
                      onChange={(e) => setEditEmail(e.target.value)}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label>Roles</Label>
                  <div className="flex flex-wrap gap-2">
                    {roleOptions.map((r) => (
                      <RoleChip
                        key={r}
                        role={r}
                        selected={editRoles.includes(r)}
                        onToggle={() => toggleSet(setEditRoles, r)}
                      />
                    ))}
                  </div>
                </div>

                {outlets.length > 1 && (
                  <div className="space-y-1.5">
                    <Label>Outlet scope</Label>
                    <div className="flex flex-wrap gap-2">
                      {outlets.map((o) => (
                        <button
                          key={o.id}
                          type="button"
                          onClick={() => toggleSet(setEditOutlets, o.id)}
                          className={`rounded-md border px-2.5 py-1 text-xs ${
                            editOutlets.includes(o.id)
                              ? 'border-primary bg-primary/10 text-primary'
                              : 'hover:bg-accent'
                          }`}
                        >
                          {o.code} — {o.name}
                        </button>
                      ))}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Empty = access to all outlets.
                    </p>
                  </div>
                )}

                {editErr && (
                  <p className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">{editErr}</p>
                )}

                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setEditingUser(null)}
                    disabled={editBusy}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" disabled={editBusy}>
                    {editBusy ? 'Saving…' : 'Save changes'}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
