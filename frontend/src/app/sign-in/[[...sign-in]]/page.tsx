import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { AuthSetupGate } from '@/components/providers/AuthSetupGate';
import { SignInView } from '@/components/auth/SignInView';
import { CLERK_CONFIGURED } from '@/lib/env';

export const metadata: Metadata = {
  title: 'Sign In',
  description: 'Sign in to your SSoma account to browse verified digital products and instant subscriptions.',
};

export default function SignInPage() {
  if (!CLERK_CONFIGURED) {
    return <AuthSetupGate title="Sign In — Clerk Configuration Required" />;
  }

  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] dark:bg-[#0B1120]">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-[#4F46E5] border-t-transparent" />
        </div>
      }
    >
      <SignInView />
    </Suspense>
  );
}
