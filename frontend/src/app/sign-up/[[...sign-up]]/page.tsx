import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { AuthSetupGate } from '@/components/providers/AuthSetupGate';
import { SignUpView } from '@/components/auth/SignUpView';
import { CLERK_CONFIGURED } from '@/lib/env';

export const metadata: Metadata = {
  title: 'Create Account',
  description: 'Create an SSoma account for instant access to verified digital products and subscriptions.',
};

export default function SignUpPage() {
  if (!CLERK_CONFIGURED) {
    return <AuthSetupGate title="Sign Up — Clerk Configuration Required" />;
  }

  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] dark:bg-[#0B1120]">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-[#4F46E5] border-t-transparent" />
        </div>
      }
    >
      <SignUpView />
    </Suspense>
  );
}
