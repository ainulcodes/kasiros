'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Menu } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useApi } from '@/lib/queries';
import { ApiCallError } from '@/lib/api';
import { PlatformSidebar } from '@/components/platform-sidebar';

type PlatformMe = {
  data: {
    user: { id: string; platform_roles: string[] };
    permissions: string[];
  };
};

export default function PlatformLayout({ children }: { children: React.ReactNode }) {
  const { token, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !token) router.replace('/login');
  }, [loading, token, router]);

  const me = useApi<PlatformMe>(token ? '/v1/platform/me' : null);
  const platformPerms = useMemo(
    () => new Set(me.data?.data.permissions ?? []),
    [me.data]
  );

  if (loading || !token) {
    return (
      <div className="flex h-screen items-center justify-center text-sm text-muted-foreground">
        Loading…
      </div>
    );
  }

  // No platform role → bounce out. The user might still have tenant access,
  // so send them to the dashboard not the login page.
  if (me.error instanceof ApiCallError && me.error.status === 403) {
    if (typeof window !== 'undefined') {
      window.location.replace('/');
    }
    return null;
  }
  if (me.error) {
    return (
      <div className="flex h-screen items-center justify-center p-8 text-sm text-destructive">
        {me.error.code ?? 'Error'}: {me.error.message}
      </div>
    );
  }
  if (!me.data) {
    return (
      <div className="flex h-screen items-center justify-center text-sm text-muted-foreground">
        Loading platform console…
      </div>
    );
  }

  return (
    <PlatformShell
      platformRoles={me.data.data.user.platform_roles}
      platformPermissions={platformPerms}
    >
      {children}
    </PlatformShell>
  );
}

function PlatformShell({
  platformRoles,
  platformPermissions,
  children
}: {
  platformRoles: string[];
  platformPermissions: ReadonlySet<string>;
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="flex h-screen overflow-hidden">
      <PlatformSidebar
        platformRoles={platformRoles}
        platformPermissions={platformPermissions}
        open={mobileOpen}
        onClose={() => setMobileOpen(false)}
      />
      <main className="flex-1 overflow-y-auto bg-muted/20">
        <div className="sticky top-0 z-20 flex items-center gap-3 border-b bg-card px-4 py-3 md:hidden">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="inline-flex h-9 w-9 items-center justify-center rounded-md border hover:bg-accent"
            aria-label="Open menu"
          >
            <Menu className="h-5 w-5" />
          </button>
          <span className="text-sm font-semibold">Platform Console</span>
        </div>
        <div className="mx-auto max-w-6xl p-4 md:p-6">{children}</div>
      </main>
    </div>
  );
}
