'use client';

import Link from 'next/link';
import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export default function SignupPage() {
  const { signup, login } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (password.length < 8) {
      setErr('Password must be at least 8 characters');
      return;
    }
    setSubmitting(true);
    setErr(null);
    try {
      await signup(email.trim(), password, displayName.trim() || email.trim());
      // Auto-login so the user lands on /onboarding to create their first tenant.
      await login(email.trim(), password);
      router.replace('/');
    } catch (caught) {
      // signup anti-enumerates with 204 — login may still fail if the email is
      // already taken. We surface the login error in that case.
      const msg = caught instanceof Error ? caught.message : 'Sign-up failed';
      setErr(msg);
      setDone(true);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30 p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Create your KasirOS account</CardTitle>
          <CardDescription>
            You'll get a verification email after signup. You can finish onboarding immediately —
            the verify link is optional for now.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="s-name">Your name</Label>
              <Input
                id="s-name"
                autoComplete="name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Andi Pratama"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="s-email">Email</Label>
              <Input
                id="s-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="s-pw">Password (min 8 chars)</Label>
              <Input
                id="s-pw"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={8}
                required
              />
            </div>

            {err && (
              <p className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">
                {err}
                {done && (
                  <span className="ml-1">
                    {' '}
                    <Link href="/login" className="font-medium underline">
                      Try logging in
                    </Link>
                    .
                  </span>
                )}
              </p>
            )}

            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting ? 'Creating account…' : 'Create account'}
            </Button>

            <p className="text-center text-xs text-muted-foreground">
              Already have an account?{' '}
              <Link href="/login" className="font-medium hover:text-foreground">
                Sign in
              </Link>
            </p>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
