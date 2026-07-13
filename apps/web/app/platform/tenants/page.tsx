'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Search } from 'lucide-react';
import { useApi } from '@/lib/queries';
import { useAuth } from '@/lib/auth';
import { Input } from '@/components/ui/input';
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

type Tenant = {
  tenant_id: string;
  name: string;
  status: 'active' | 'suspended' | 'archived';
  plan_id: string | null;
  member_count: number;
  created_at: string;
  suspend_reason: string | null;
};

const STATUSES = ['all', 'active', 'suspended', 'archived'] as const;

export default function PlatformTenantsPage() {
  const { token } = useAuth();
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('all');
  const [search, setSearch] = useState('');
  const list = useApi<{ data: Tenant[] }>(
    token ? '/v1/platform/tenants' : null,
    {
      search: {
        status: status === 'all' ? undefined : status,
        search: search.trim() || undefined
      }
    }
  );

  const rows = list.data?.data ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Tenants</h1>
        <p className="text-sm text-muted-foreground">
          Every tenant on the platform. Click a row to view details, members, and suspend/resume.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filter</CardTitle>
          <CardDescription>Search by tenant id or name; filter by status.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-3">
            <div className="relative flex-1 min-w-[240px]">
              <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                className="pl-8"
                placeholder="Search…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="flex gap-1.5">
              {STATUSES.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStatus(s)}
                  className={`rounded-md border px-2.5 py-1.5 text-xs ${
                    status === s
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'hover:bg-accent'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">All tenants ({rows.length})</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Plan</TableHead>
                <TableHead>Members</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Created</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((t) => (
                <TableRow key={t.tenant_id}>
                  <TableCell>
                    <Link
                      href={`/platform/tenants/${t.tenant_id}`}
                      className="font-medium hover:underline"
                    >
                      {t.name}
                    </Link>
                    <div className="font-mono text-[10px] text-muted-foreground">
                      {t.tenant_id}
                    </div>
                  </TableCell>
                  <TableCell className="text-xs">{t.plan_id ?? '—'}</TableCell>
                  <TableCell className="text-xs">{t.member_count}</TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        t.status === 'active'
                          ? 'secondary'
                          : t.status === 'suspended'
                            ? 'destructive'
                            : 'outline'
                      }
                    >
                      {t.status}
                    </Badge>
                    {t.suspend_reason && (
                      <div className="mt-1 text-[10px] text-muted-foreground">
                        {t.suspend_reason}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-xs">{t.created_at.slice(0, 10)}</TableCell>
                </TableRow>
              ))}
              {rows.length === 0 && !list.loading && (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-sm text-muted-foreground">
                    No tenants match.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
