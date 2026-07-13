'use client';

import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

function VerifyContent() {
  const { verifyEmail } = useAuth();
  const searchParams = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const [status, setStatus] = useState<'pending' | 'ok' | 'error'>(token ? 'pending' : 'error');
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setErr('Missing verification token in URL');
      return;
    }
    verifyEmail(token)
      .then(() => setStatus('ok'))
      .catch((e) => { setStatus('error'); setErr(e instanceof Error ? e.message : 'Verify failed'); });
  }, [token, verifyEmail]);

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle>
          {status === 'pending' && 'Verifying your email…'}
          {status === 'ok' && 'Email verified ✓'}
          {status === 'error' && 'Verification failed'}
        </CardTitle>
        <CardDescription>
          {status === 'ok' && 'Thanks. You can close this tab or sign in.'}
          {status === 'error' && (err ?? 'The link may have expired or been used already.')}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Link href="/login" className="text-sm font-medium hover:underline">
          → Continue to sign in
        </Link>
      </CardContent>
    </Card>
  );
}

export default function VerifyEmailPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30 p-6">
      <Suspense fallback={null}>
        <VerifyContent />
      </Suspense>
    </div>
  );
}
