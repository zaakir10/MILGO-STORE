import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { AuthSetupGate } from '@/components/providers/AuthSetupGate';
import { ForgotPasswordView } from '@/components/auth/ForgotPasswordView';
import { CLERK_CONFIGURED } from '@/lib/env';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Forgot Password',
  description: 'Reset your SSoma account password securely using email verification.',
};

export default function ForgotPasswordPage() {
  if (!CLERK_CONFIGURED) {
    return <AuthSetupGate title="Reset Password — Clerk Configuration Required" />;
  }

  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] dark:bg-[#0B1120]">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-[#4F46E5] border-t-transparent" />
        </div>
      }
    >
      <ForgotPasswordView />
    </Suspense>
  );
}
