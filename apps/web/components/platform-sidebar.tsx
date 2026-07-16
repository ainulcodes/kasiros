'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  BookOpen,
  Gauge,
  LayoutDashboard,
  LogOut,
  ScrollText,
  ShieldCheck,
  Store,
  Users
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/lib/auth';
import type { ReactNode } from 'react';

type NavItem = {
  label: string;
  href: string;
  icon: ReactNode;
  requires?: string;          // platform permission code
};

const NAV: NavItem[] = [
  { label: 'Overview',  href: '/platform',          icon: <LayoutDashboard className="h-4 w-4" />, requires: 'platform.tenant.read' },
  { label: 'Tenants',   href: '/platform/tenants',  icon: <Store className="h-4 w-4" />,           requires: 'platform.tenant.read' },
  { label: 'Audit log', href: '/platform/audit',    icon: <ScrollText className="h-4 w-4" />,      requires: 'platform.audit.read' },
  { label: 'Health',    href: '/platform/health',   icon: <Gauge className="h-4 w-4" />,           requires: 'platform.system.health' },
  { label: 'Platform users', href: '/platform/users', icon: <Users className="h-4 w-4" />,        requires: 'platform.role.grant' },
  { label: 'Docs',      href: '/platform/docs',     icon: <BookOpen className="h-4 w-4" />,        requires: 'platform.tenant.read' }
];

export function PlatformSidebar({
  platformRoles,
  platformPermissions,
  open = false,
  onClose
}: {
  platformRoles: string[];
  platformPermissions: ReadonlySet<string>;
  open?: boolean;
  onClose?: () => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { meta, logout } = useAuth();

  const visible = NAV.filter((item) => !item.requires || platformPermissions.has(item.requires));

  return (
    <>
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
          'fixed inset-y-0 left-0 z-40 transition-transform',
          'md:relative md:translate-x-0',
          open ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
        )}
      >
      <div className="flex items-center gap-2 border-b px-5 py-4">
        <ShieldCheck className="h-5 w-5 text-primary" />
        <div>
          <div className="text-base font-semibold leading-tight">Platform</div>
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">SaaS console</div>
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto p-2">
        {visible.map((item) => {
          const isActive = item.href === '/platform'
            ? pathname === '/platform'
            : pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              onClick={onClose}
              href={item.href}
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

      <div className="border-t p-4 text-xs">
        {meta && (
          <div className="mb-3 rounded-md border bg-muted/30 p-2">
            <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
              Signed in as
            </div>
            <div className="font-medium">{meta.display_name}</div>
            <div className="mt-1 flex flex-wrap gap-1">
              {platformRoles.map((r) => (
                <span
                  key={r}
                  className="rounded-md border bg-background px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide"
                >
                  {r.replace('PLATFORM_', '')}
                </span>
              ))}
            </div>
          </div>
        )}

        <button
          onClick={() => {
            logout();
            router.push('/login');
          }}
          className="flex w-full items-center justify-center gap-2 rounded-md border px-3 py-2 hover:bg-accent"
        >
          <LogOut className="h-3.5 w-3.5" />
          Log out
        </button>
      </div>
    </aside>
    </>
  );
}
