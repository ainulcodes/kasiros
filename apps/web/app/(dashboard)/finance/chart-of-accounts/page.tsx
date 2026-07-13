'use client';

import { useApi } from '@/lib/queries';
import { useAuth } from '@/lib/auth';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

type Account = {
  id: string;
  code: string;
  name: string;
  type: string;
  normalBalance: string;
  isPostable: boolean;
  isSystem: boolean;
  cashFlowClass: string | null;
};

const TYPE_ORDER: Record<string, number> = {
  asset: 1,
  contra_asset: 2,
  liability: 3,
  equity: 4,
  revenue: 5,
  contra_revenue: 6,
  expense: 7
};

const TYPE_LABEL: Record<string, string> = {
  asset: 'Assets',
  contra_asset: 'Contra-Assets',
  liability: 'Liabilities',
  equity: 'Equity',
  revenue: 'Revenue',
  contra_revenue: 'Contra-Revenue',
  expense: 'Expenses'
};

export default function ChartOfAccountsPage() {
  const { token } = useAuth();
  const list = useApi<{ data: Account[] }>(token ? '/v1/finance/chart-of-accounts' : null);
  const accounts = list.data?.data ?? [];
  const grouped = new Map<string, Account[]>();
  for (const a of accounts) {
    if (!grouped.has(a.type)) grouped.set(a.type, []);
    grouped.get(a.type)!.push(a);
  }
  const orderedTypes = [...grouped.keys()].sort(
    (a, b) => (TYPE_ORDER[a] ?? 99) - (TYPE_ORDER[b] ?? 99)
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Chart of Accounts</h1>
        <p className="text-sm text-muted-foreground">
          Indonesian SAK ETAP default seed (32 accounts) — TECHNICAL_DESIGN §9.3. Custom accounts can be added later.
        </p>
      </div>

      {orderedTypes.map((type) => {
        const accs = grouped.get(type)!;
        return (
          <Card key={type}>
            <CardHeader>
              <CardTitle className="text-base">{TYPE_LABEL[type] ?? type}</CardTitle>
              <CardDescription>{accs.length} account(s)</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-32">Code</TableHead>
                    <TableHead>Name</TableHead>
                    <TableHead>Normal balance</TableHead>
                    <TableHead>Cashflow</TableHead>
                    <TableHead>Flags</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {accs.map((a) => (
                    <TableRow key={a.id}>
                      <TableCell className="font-mono text-xs">{a.code}</TableCell>
                      <TableCell className="font-medium">{a.name}</TableCell>
                      <TableCell>
                        <Badge variant={a.normalBalance === 'debit' ? 'secondary' : 'outline'}>
                          {a.normalBalance}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {a.cashFlowClass ?? '—'}
                      </TableCell>
                      <TableCell className="space-x-1">
                        {a.isSystem && <Badge variant="muted">system</Badge>}
                        {!a.isPostable && <Badge variant="outline">header</Badge>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        );
      })}

      {accounts.length === 0 && !list.loading && (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            No accounts seeded yet.
          </CardContent>
        </Card>
      )}
    </div>
  );
}
