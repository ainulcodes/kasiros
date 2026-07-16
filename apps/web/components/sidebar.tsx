'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { currentStatus, subscribe, type SyncStatus } from '@/lib/sync';
import {
  ArrowDownUp,
  BookOpen,
  Boxes,
  CalendarClock,
  ChefHat,
  Check,
  ClipboardCheck,
  Copy,
  CreditCard,
  FileText,
  Home,
  Landmark,
  Briefcase,
  Layers,
  LineChart,
  Lock,
  LogOut,
  Package,
  PackagePlus,
  Receipt,
  ScrollText,
  Scale,
  Settings,
  Store,
  Table2,
  Truck,
  Users,
  Wallet
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/lib/auth';
import type { ReactNode } from 'react';

type NavItem = {
  label: string;
  href: string;
  icon: ReactNode;
  // engine id required for visibility (`null` = always-visible)
  engine: string | null;
  // Optional permission gate. If set, the user's roles must unlock this
  // permission OR the item is hidden entirely (no more clicking through to
  // a 403). Pick the LOOSEST permission that actually keeps the page useful
  // — usually the read permission of the engine.
  requires?: string;
};

const NAV: NavItem[] = [
  { label: 'Dashboard',     href: '/',                       icon: <Home className="h-4 w-4" />,         engine: null },
  { label: 'POS Terminal',  href: '/pos',                    icon: <Receipt className="h-4 w-4" />,      engine: 'pos',        requires: 'pos.transaction.create' },
  { label: 'Transactions',  href: '/pos/transactions',       icon: <ScrollText className="h-4 w-4" />,   engine: 'pos',        requires: 'pos.transaction.create' },
  { label: 'KDS',           href: '/pos/kds',                icon: <ChefHat className="h-4 w-4" />,      engine: 'pos',        requires: 'pos.transaction.create' },
  { label: 'Tables',        href: '/pos/tables',             icon: <Table2 className="h-4 w-4" />,       engine: 'pos',        requires: 'pos.transaction.create' },
  { label: 'Outlets',       href: '/pos/outlets',            icon: <Store className="h-4 w-4" />,        engine: 'pos',        requires: 'master.product.write' },
  { label: 'Shifts',        href: '/pos/shifts',             icon: <CalendarClock className="h-4 w-4"/>, engine: 'pos',        requires: 'pos.transaction.create' },
  { label: 'Master Barang', href: '/master/products',        icon: <Package className="h-4 w-4" />,      engine: 'master',     requires: 'master.product.read' },
  { label: 'Customers',     href: '/master/customers',       icon: <Users className="h-4 w-4" />,        engine: 'master',     requires: 'master.product.read' },
  { label: 'Stock balances',href: '/inventory/balances',     icon: <Boxes className="h-4 w-4" />,        engine: 'inventory',  requires: 'master.product.read' },
  { label: 'Movements',     href: '/inventory/movements',    icon: <ArrowDownUp className="h-4 w-4" />,  engine: 'inventory',  requires: 'master.product.read' },
  { label: 'Warehouses',    href: '/inventory/warehouses',   icon: <Store className="h-4 w-4" />,        engine: 'inventory',  requires: 'master.product.write' },
  { label: 'Ingredients',   href: '/inventory/ingredients',  icon: <Package className="h-4 w-4" />,      engine: 'inventory',  requires: 'master.product.write' },
  { label: 'Recipes',       href: '/inventory/recipes',      icon: <Layers className="h-4 w-4" />,       engine: 'inventory',  requires: 'master.product.write' },
  { label: 'Goods receipts',href: '/inventory/goods-receipts', icon: <PackagePlus className="h-4 w-4"/>, engine: 'inventory',  requires: 'master.product.write' },
  { label: 'Stock opname',  href: '/inventory/opname',       icon: <ClipboardCheck className="h-4 w-4"/>,engine: 'inventory',  requires: 'master.product.write' },
  { label: 'Batches (FEFO)',href: '/inventory/batches',      icon: <Boxes className="h-4 w-4" />,        engine: 'inventory',  requires: 'master.product.read' },
  { label: 'Suppliers',     href: '/procurement/suppliers',  icon: <Truck className="h-4 w-4" />,        engine: 'procurement',requires: 'procurement.supplier.write' },
  { label: 'Purchase orders',href:'/procurement/purchase-orders', icon: <PackagePlus className="h-4 w-4"/>, engine: 'procurement', requires: 'procurement.po.write' },
  { label: 'Employees',     href: '/hr/employees',           icon: <Briefcase className="h-4 w-4" />,    engine: 'hr',         requires: 'hr.employee.read' },
  { label: 'Payroll',       href: '/hr/payroll',             icon: <Wallet className="h-4 w-4" />,       engine: 'hr',         requires: 'hr.payroll.read' },
  { label: 'Journals',      href: '/finance/journals',       icon: <Wallet className="h-4 w-4" />,       engine: 'finance',    requires: 'finance.report.read' },
  { label: 'Manual journal',href: '/finance/journals/manual',icon: <BookOpen className="h-4 w-4" />,     engine: 'finance',    requires: 'finance.journal.manual_post' },
  { label: 'Trial balance', href: '/finance/reports/trial-balance', icon: <Scale className="h-4 w-4"/>, engine: 'finance',    requires: 'finance.report.read' },
  { label: 'Income statement', href: '/finance/reports/income-statement', icon: <LineChart className="h-4 w-4"/>, engine: 'finance', requires: 'finance.report.read' },
  { label: 'Balance sheet', href: '/finance/reports/balance-sheet', icon: <FileText className="h-4 w-4"/>, engine: 'finance',  requires: 'finance.report.read' },
  { label: 'Tax (PPN)',     href: '/finance/tax',            icon: <Landmark className="h-4 w-4" />,     engine: 'finance',    requires: 'finance.report.read' },
  { label: 'NSFP',          href: '/finance/tax/nsfp',       icon: <ScrollText className="h-4 w-4" />,   engine: 'finance',    requires: 'finance.config' },
  { label: 'Tax calendar',  href: '/finance/tax/calendar',   icon: <CalendarClock className="h-4 w-4"/>, engine: 'finance',    requires: 'finance.report.read' },
  { label: 'Periods',       href: '/finance/periods',        icon: <Lock className="h-4 w-4" />,         engine: 'finance',    requires: 'finance.period.close' },
  { label: 'CoA',           href: '/finance/chart-of-accounts', icon: <ScrollText className="h-4 w-4"/>, engine: 'finance',   requires: 'finance.report.read' },
  { label: 'Users',         href: '/admin/users',            icon: <Users className="h-4 w-4" />,        engine: 'admin',      requires: 'tenant.read' },
  { label: 'Settings',      href: '/admin/settings',         icon: <Settings className="h-4 w-4" />,     engine: 'admin',      requires: 'tenant.read' }
];

export function Sidebar({
  activeEngines,
  userPermissions,
  open = false,
  onClose
}: {
  activeEngines: ReadonlySet<string>;
  // Flat set of permission codes the current user's roles unlock across all
  // active engines. Sourced from /v1/admin/me/capabilities. An empty/undefined
  // set hides every gated item — only the always-visible Dashboard remains.
  userPermissions: ReadonlySet<string>;
  // Mobile drawer state: hidden by default (< md), slides in when `open`.
  // Desktop (md+) ignores these — sidebar is always visible.
  open?: boolean;
  onClose?: () => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { meta, logout } = useAuth();

  const visibleItems = NAV.filter((item) => {
    if (item.engine !== null && !activeEngines.has(item.engine)) return false;
    if (item.requires && !userPermissions.has(item.requires)) return false;
    return true;
  });

  return (
    <>
      {/* Mobile backdrop — visible only when open on small screens. */}
      {open && (
        <div
          className="fixed inset-0 z-30 bg-black/40 md:hidden"
          onClick={onClose}
          aria-hidden
        />
      )}
      <aside
        className={cn(
          'flex h-screen w-64 flex-col border-r bg-card',
          // Mobile: fixed drawer that slides in/out
          'fixed inset-y-0 left-0 z-40 transition-transform',
          // Desktop: normal in-flow, always visible
          'md:relative md:translate-x-0',
          open ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
        )}
      >
      <div className="flex items-center gap-2 border-b px-5 py-4">
        <CreditCard className="h-5 w-5" />
        <span className="text-base font-semibold">KasirOS</span>
      </div>
      <nav className="flex-1 overflow-y-auto p-2">
        {visibleItems.map((item) => {
          // Pick the longest matching prefix as active so /finance/tax/nsfp
          // doesn't also light up /finance/tax. Exact match wins; otherwise
          // startsWith is allowed only if no longer sibling route matches.
          const matchesPrefix = (item.href === '/'
            ? pathname === '/'
            : pathname === item.href || pathname.startsWith(`${item.href}/`));
          const hasLongerMatch = matchesPrefix && visibleItems.some((other) =>
            other !== item &&
            other.href !== '/' &&
            other.href.length > item.href.length &&
            (pathname === other.href || pathname.startsWith(`${other.href}/`))
          );
          const isActive = matchesPrefix && !hasLongerMatch;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onClose}
              className={cn(
                'mb-1 flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors',
                isActive
                  ? 'bg-primary text-primary-foreground'
                  : 'text-foreground hover:bg-accent hover:text-accent-foreground'
              )}
            >
              {item.icon}
              {item.label}
            </Link>
          );
        })}
      </nav>
      <SyncIndicator />
      <div className="border-t p-4">
        {meta && meta.active_tenant_name && (
          <div className="mb-3 rounded-md border bg-muted/30 p-2">
            <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Workspace</div>
            <div className="font-medium">{meta.active_tenant_name}</div>
            {meta.tenants.length > 1 && (
              <Link
                href="/auth/select-tenant"
                className="mt-1 inline-block text-xs text-muted-foreground hover:text-foreground hover:underline"
              >
                Switch ({meta.tenants.length} workspaces) →
              </Link>
            )}
          </div>
        )}
        <div className="mb-2 text-xs text-muted-foreground">Signed in as</div>
        <div className="text-sm font-medium">{meta?.display_name ?? '—'}</div>
        <div className="text-xs text-muted-foreground">
          <Badge>{meta?.role}</Badge>
        </div>
        <details className="mt-3 rounded-md border bg-muted/30 p-2">
          <summary className="cursor-pointer text-[11px] text-muted-foreground">Debug ids</summary>
          <div className="mt-1.5 space-y-1.5">
            <CopyRow label="tenant_id" value={meta?.tid ?? ''} />
            <CopyRow label="external_id" value={meta?.sub ?? ''} />
          </div>
        </details>
        <button
          onClick={() => {
            logout();
            router.push('/login');
          }}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-md border px-3 py-2 text-sm hover:bg-accent"
        >
          <LogOut className="h-4 w-4" />
          Log out
        </button>
      </div>
    </aside>
    </>
  );
}

function SyncIndicator() {
  const [status, setStatus] = useState<SyncStatus>({ online: true, pending: 0 });
  useEffect(() => {
    let live = true;
    currentStatus().then((s) => { if (live) setStatus(s); }).catch(() => {});
    const off = subscribe((s) => setStatus(s));
    const onlineHandler = () => setStatus((p) => ({ ...p, online: true }));
    const offlineHandler = () => setStatus((p) => ({ ...p, online: false }));
    if (typeof window !== 'undefined') {
      window.addEventListener('online', onlineHandler);
      window.addEventListener('offline', offlineHandler);
    }
    return () => {
      live = false;
      off();
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', onlineHandler);
        window.removeEventListener('offline', offlineHandler);
      }
    };
  }, []);
  const tone = !status.online
    ? 'bg-red-50 text-red-700'
    : status.pending > 0
      ? 'bg-amber-50 text-amber-700'
      : 'bg-green-50 text-green-700';
  const label = !status.online
    ? 'Offline'
    : status.pending > 0
      ? `Syncing · ${status.pending} pending`
      : 'Online';
  return (
    <div className={`mx-3 mb-2 mt-1 flex items-center gap-2 rounded-md border px-2 py-1.5 text-xs ${tone}`}>
      <span className={`inline-block h-2 w-2 rounded-full ${
        !status.online ? 'bg-red-500' : status.pending > 0 ? 'bg-amber-500' : 'bg-green-500'
      }`} />
      <span className="flex-1 font-medium">{label}</span>
    </div>
  );
}

function Badge({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center rounded-md border bg-background px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide">
      {children}
    </span>
  );
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  if (!value) return null;
  return (
    <div className="flex items-center justify-between gap-2 text-[11px]">
      <span className="text-muted-foreground">{label}</span>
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
        title="Copy"
        className="group inline-flex items-center gap-1 font-mono hover:text-foreground"
      >
        <span>{value.length > 14 ? `${value.slice(0, 14)}…` : value}</span>
        {copied ? (
          <Check className="h-3 w-3 text-green-600" />
        ) : (
          <Copy className="h-3 w-3 opacity-40 group-hover:opacity-100" />
        )}
      </button>
    </div>
  );
}
