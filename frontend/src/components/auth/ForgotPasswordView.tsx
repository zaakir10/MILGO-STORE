'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth, useSignIn } from '@clerk/nextjs';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
} from 'lucide-react';
import { AuthShell } from '@/components/auth/AuthShell';
import {
  DEFAULT_POST_AUTH_URL,
  formatClerkError,
  loadRememberedEmail,
  resolveSafeRedirectUrl,
} from '@/lib/authHelpers';

type ResetStep = 'request' | 'verify_code' | 'new_password' | 'second_factor';

export function ForgotPasswordView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isLoaded: isAuthLoaded, isSignedIn } = useAuth();
  const { signIn, errors, fetchStatus } = useSignIn();

  const rawRedirect = searchParams.get('redirect_url');
  const safeRedirectUrl = resolveSafeRedirectUrl(rawRedirect, DEFAULT_POST_AUTH_URL);

  const [step, setStep] = useState<ResetStep>('request');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [signOutOthers, setSignOutOthers] = useState(true);
  const [resendCooldown, setResendCooldown] = useState(0);

  const [emailError, setEmailError] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const isBusy = fetchStatus === 'fetching';

  useEffect(() => {
    const queryEmail = searchParams.get('email');
    if (queryEmail && queryEmail.includes('@')) {
      setEmail(queryEmail);
      return;
    }
    const saved = loadRememberedEmail();
    if (saved.remembered && saved.email) {
      setEmail(saved.email);
    }
  }, [searchParams]);

  useEffect(() => {
    if (isAuthLoaded && isSignedIn) {
      router.replace(safeRedirectUrl);
    }
  }, [isAuthLoaded, isSignedIn, router, safeRedirectUrl]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  const navigateWithDecorate = (decorateUrl?: (url: string) => string) => {
    const target = decorateUrl ? decorateUrl(safeRedirectUrl) : safeRedirectUrl;
    if (target.startsWith('http')) {
      window.location.href = target;
      return;
    }
    router.replace(target);
  };

  const buildClerkErrorPayload = () => ({
    global: errors?.global ?? null,
    fields: errors?.fields ? { ...errors.fields } : undefined,
  });

  const handleRequestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmailError(null);
    setFormError(null);
    setStatusMessage(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setEmailError('Please enter a valid email address.');
      return;
    }
    if (!signIn) {
      setFormError('Authentication service is initializing. Please try again.');
      return;
    }

    const createRes = await signIn.create({ identifier: trimmedEmail });
    if (createRes.error) {
      setFormError(
        formatClerkError(
          createRes.error,
          buildClerkErrorPayload(),
          'No SSoma account was found for that email address.',
        ),
      );
      return;
    }

    const sendRes = await signIn.resetPasswordEmailCode.sendCode();
    if (sendRes.error) {
      setFormError(
        formatClerkError(
          sendRes.error,
          buildClerkErrorPayload(),
          'Unable to send a password reset code to that email.',
        ),
      );
      return;
    }

    setResendCooldown(30);
    setStatusMessage(`We sent a 6-digit password reset code to ${trimmedEmail}.`);
    setStep('verify_code');
  };

  const handleVerifyCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCodeError(null);
    setFormError(null);

    const cleanCode = code.trim();
    if (!cleanCode) {
      setCodeError('Please enter the reset code sent to your email.');
      return;
    }
    if (!signIn) return;

    const { error } = await signIn.resetPasswordEmailCode.verifyCode({ code: cleanCode });
    if (error) {
      setFormError(
        formatClerkError(
          error,
          buildClerkErrorPayload(),
          'Invalid or expired verification code. Please check your inbox or resend.',
        ),
      );
      return;
    }

    setStatusMessage('Code verified. Choose a strong new password below.');
    setStep('new_password');
  };

  const handleNewPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError(null);
    setConfirmError(null);
    setFormError(null);

    let hasLocalError = false;
    if (!newPassword || newPassword.length < 8) {
      setPasswordError('New password must be at least 8 characters long.');
      hasLocalError = true;
    }
    if (!confirmPassword) {
      setConfirmError('Please confirm your new password.');
      hasLocalError = true;
    } else if (confirmPassword !== newPassword) {
      setConfirmError('Passwords do not match.');
      hasLocalError = true;
    }
    if (hasLocalError || !signIn) return;

    const { error } = await signIn.resetPasswordEmailCode.submitPassword({
      password: newPassword,
      signOutOfOtherSessions: signOutOthers,
    });

    if (error) {
      setFormError(
        formatClerkError(
          error,
          buildClerkErrorPayload(),
          'Unable to update password. Please choose a stronger password.',
        ),
      );
      return;
    }

    if (signIn.status === 'complete') {
      const finalizeRes = await signIn.finalize({
        navigate: ({ decorateUrl }) => navigateWithDecorate(decorateUrl),
      });
      if (finalizeRes.error) {
        setFormError(formatClerkError(finalizeRes.error, buildClerkErrorPayload()));
      }
      return;
    }

    if (signIn.status === 'needs_second_factor' || signIn.status === 'needs_client_trust') {
      setCode('');
      setStatusMessage('Your password was updated. Enter your 2-factor code to finish signing in.');
      setStep('second_factor');
      return;
    }

    router.replace('/sign-in');
  };

  const handleSecondFactorSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCodeError(null);
    setFormError(null);

    const cleanCode = code.trim();
    if (!cleanCode) {
      setCodeError('Please enter your verification code.');
      return;
    }
    if (!signIn) return;

    const strategies = (signIn.supportedSecondFactors ?? []).map((f) => f.strategy);
    const res = strategies.includes('totp')
      ? await signIn.mfa.verifyTOTP({ code: cleanCode })
      : await signIn.mfa.verifyEmailCode({ code: cleanCode });

    if (res.error) {
      setFormError(formatClerkError(res.error, buildClerkErrorPayload(), 'Invalid verification code.'));
      return;
    }

    const finalizeRes = await signIn.finalize({
      navigate: ({ decorateUrl }) => navigateWithDecorate(decorateUrl),
    });
    if (finalizeRes.error) {
      setFormError(formatClerkError(finalizeRes.error, buildClerkErrorPayload()));
    }
  };

  const handleResendCode = async () => {
    if (!signIn || resendCooldown > 0) return;
    setFormError(null);
    const { error } = await signIn.resetPasswordEmailCode.sendCode();
    if (error) {
      setFormError(formatClerkError(error, buildClerkErrorPayload()));
      return;
    }
    setResendCooldown(30);
    setStatusMessage(`A fresh reset code was sent to ${email.trim()}.`);
  };

  const signInHref =
    safeRedirectUrl !== DEFAULT_POST_AUTH_URL
      ? `/sign-in?redirect_url=${encodeURIComponent(safeRedirectUrl)}`
      : '/sign-in';

  return (
    <AuthShell
      headline="Recover Access Safely"
      subtitle="Verify your registered email address with a one-time code to set a new password and jump right back into SSoma."
      highlights={[
        'One-Time Email Verification',
        'Optional Sign-Out on Other Devices',
        'Instant Return to Marketplace',
      ]}
    >
      {isAuthLoaded && isSignedIn ? (
        <div className="flex flex-col items-center py-8 text-center">
          <Loader2 className="h-6 w-6 animate-spin text-[#4F46E5] dark:text-[#818CF8]" />
          <p className="mt-3 text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
            Redirecting to Products…
          </p>
        </div>
      ) : (
        <div>
          <Link
            href={signInHref}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#475569] transition-colors hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Sign In</span>
          </Link>

          <div className="mt-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#5B52F6]/15 dark:text-[#818CF8]">
              {step === 'new_password' ? (
                <CheckCircle2 className="h-5 w-5" />
              ) : (
                <KeyRound className="h-5 w-5" />
              )}
            </div>
            <h2 className="mt-3 font-display text-2xl font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
              {step === 'request'
                ? 'Forgot Password'
                : step === 'verify_code'
                  ? 'Enter Reset Code'
                  : step === 'new_password'
                    ? 'Set New Password'
                    : 'Verify Identity'}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#475569] dark:text-[#94A3B8]">
              {statusMessage ||
                'Enter your account email address and we will send you a password reset code.'}
            </p>
          </div>

          {formError && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          {step === 'request' && (
            <form onSubmit={handleRequestSubmit} noValidate className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="forgot-email"
                  className="mb-1.5 block text-[13px] font-semibold text-[#0F172A] dark:text-[#E2E8F0]"
                >
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B] dark:text-[#94A3B8]" />
                  <input
                    id="forgot-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    inputMode="email"
                    required
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (emailError) setEmailError(null);
                      if (formError) setFormError(null);
                    }}
                    placeholder="you@example.com"
                    aria-invalid={Boolean(emailError)}
                    className={`h-11 w-full rounded-xl border bg-[#F8FAFC] pl-10 pr-3.5 text-sm text-[#0F172A] placeholder-[#94A3B8] transition-colors focus:bg-white focus:outline-none focus:ring-2 dark:bg-[#0E1726] dark:text-[#F8FAFC] dark:placeholder-[#64748B] dark:focus:bg-[#0B1120] ${
                      emailError
                        ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/20'
                        : 'border-[#E2E8F0] focus:border-[#4F46E5] focus:ring-[#4F46E5]/15 dark:border-[#24324D] dark:focus:border-[#818CF8] dark:focus:ring-[#818CF8]/20'
                    }`}
                  />
                </div>
                {emailError && (
                  <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                    {emailError}
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={isBusy}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#4F46E5] px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#4338CA] disabled:cursor-not-allowed disabled:opacity-60 dark:bg-[#5B52F6] dark:hover:bg-[#4F46E5]"
              >
                {isBusy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Sending Reset Code…</span>
                  </>
                ) : (
                  <>
                    <span>Send Reset Code</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </form>
          )}

          {step === 'verify_code' && (
            <form onSubmit={handleVerifyCodeSubmit} noValidate className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="forgot-code"
                  className="mb-1.5 block text-[13px] font-semibold text-[#0F172A] dark:text-[#E2E8F0]"
                >
                  Verification Code
                </label>
                <input
                  id="forgot-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value);
                    if (codeError) setCodeError(null);
                    if (formError) setFormError(null);
                  }}
                  placeholder="Enter 6-digit code"
                  className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 text-center font-mono text-base tracking-widest text-[#0F172A] placeholder:font-sans placeholder:text-sm placeholder:tracking-normal placeholder:text-[#94A3B8] focus:border-[#4F46E5] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]/15 dark:border-[#24324D] dark:bg-[#0E1726] dark:text-[#F8FAFC] dark:focus:border-[#818CF8]"
                />
                {codeError && (
                  <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                    {codeError}
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={isBusy}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#4F46E5] px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#4338CA] disabled:cursor-not-allowed disabled:opacity-60 dark:bg-[#5B52F6] dark:hover:bg-[#4F46E5]"
              >
                {isBusy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Verifying…</span>
                  </>
                ) : (
                  <>
                    <span>Verify Code</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>

              <div className="flex items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  onClick={async () => {
                    setStep('request');
                    setCode('');
                    setFormError(null);
                    setStatusMessage(null);
                    if (signIn) await signIn.reset();
                  }}
                  className="font-medium text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]"
                >
                  Change email
                </button>
                <button
                  type="button"
                  onClick={handleResendCode}
                  disabled={resendCooldown > 0 || isBusy}
                  className="font-semibold text-[#4F46E5] hover:underline disabled:cursor-not-allowed disabled:opacity-50 dark:text-[#818CF8]"
                >
                  {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend code'}
                </button>
              </div>
            </form>
          )}

          {step === 'new_password' && (
            <form onSubmit={handleNewPasswordSubmit} noValidate className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="forgot-new-password"
                  className="mb-1.5 block text-[13px] font-semibold text-[#0F172A] dark:text-[#E2E8F0]"
                >
                  New Password
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B] dark:text-[#94A3B8]" />
                  <input
                    id="forgot-new-password"
                    type={showNewPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => {
                      setNewPassword(e.target.value);
                      if (passwordError) setPasswordError(null);
                      if (confirmError && confirmPassword === e.target.value) setConfirmError(null);
                      if (formError) setFormError(null);
                    }}
                    placeholder="At least 8 characters"
                    className={`h-11 w-full rounded-xl border bg-[#F8FAFC] pl-10 pr-11 text-sm text-[#0F172A] placeholder-[#94A3B8] transition-colors focus:bg-white focus:outline-none focus:ring-2 dark:bg-[#0E1726] dark:text-[#F8FAFC] dark:placeholder-[#64748B] dark:focus:bg-[#0B1120] ${
                      passwordError
                        ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/20'
                        : 'border-[#E2E8F0] focus:border-[#4F46E5] focus:ring-[#4F46E5]/15 dark:border-[#24324D] dark:focus:border-[#818CF8] dark:focus:ring-[#818CF8]/20'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((prev) => !prev)}
                    aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                    title={showNewPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-[#64748B] transition-colors hover:bg-[#E2E8F0]/60 hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#1E293B] dark:hover:text-[#F8FAFC]"
                  >
                    {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {passwordError && (
                  <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                    {passwordError}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="forgot-confirm-password"
                  className="mb-1.5 block text-[13px] font-semibold text-[#0F172A] dark:text-[#E2E8F0]"
                >
                  Confirm New Password
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B] dark:text-[#94A3B8]" />
                  <input
                    id="forgot-confirm-password"
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      if (confirmError) setConfirmError(null);
                      if (formError) setFormError(null);
                    }}
                    placeholder="Re-enter your new password"
                    className={`h-11 w-full rounded-xl border bg-[#F8FAFC] pl-10 pr-11 text-sm text-[#0F172A] placeholder-[#94A3B8] transition-colors focus:bg-white focus:outline-none focus:ring-2 dark:bg-[#0E1726] dark:text-[#F8FAFC] dark:placeholder-[#64748B] dark:focus:bg-[#0B1120] ${
                      confirmError
                        ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/20'
                        : 'border-[#E2E8F0] focus:border-[#4F46E5] focus:ring-[#4F46E5]/15 dark:border-[#24324D] dark:focus:border-[#818CF8] dark:focus:ring-[#818CF8]/20'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                    title={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                    className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-[#64748B] transition-colors hover:bg-[#E2E8F0]/60 hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#1E293B] dark:hover:text-[#F8FAFC]"
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                {confirmError && (
                  <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                    {confirmError}
                  </p>
                )}
              </div>

              <label className="inline-flex cursor-pointer select-none items-center gap-2 text-xs font-medium text-[#475569] dark:text-[#94A3B8]">
                <span className="relative flex h-4 w-4 items-center justify-center">
                  <input
                    type="checkbox"
                    checked={signOutOthers}
                    onChange={(e) => setSignOutOthers(e.target.checked)}
                    className="peer sr-only"
                  />
                  <span className="flex h-4 w-4 items-center justify-center rounded border border-[#CBD5E1] bg-white transition-colors peer-checked:border-[#4F46E5] peer-checked:bg-[#4F46E5] dark:border-[#334669] dark:bg-[#0E1726] dark:peer-checked:border-[#5B52F6] dark:peer-checked:bg-[#5B52F6]">
                    {signOutOthers && <Check className="h-3 w-3 text-white" strokeWidth={3} />}
                  </span>
                </span>
                <span>Sign out of all other sessions</span>
              </label>

              <button
                type="submit"
                disabled={isBusy}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#4F46E5] px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#4338CA] disabled:cursor-not-allowed disabled:opacity-60 dark:bg-[#5B52F6] dark:hover:bg-[#4F46E5]"
              >
                {isBusy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Updating Password…</span>
                  </>
                ) : (
                  <>
                    <span>Update Password &amp; Sign In</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </form>
          )}

          {step === 'second_factor' && (
            <form onSubmit={handleSecondFactorSubmit} noValidate className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="forgot-mfa-code"
                  className="mb-1.5 block text-[13px] font-semibold text-[#0F172A] dark:text-[#E2E8F0]"
                >
                  2-Factor Code
                </label>
                <input
                  id="forgot-mfa-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value);
                    if (codeError) setCodeError(null);
                    if (formError) setFormError(null);
                  }}
                  placeholder="Enter 6-digit code"
                  className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 text-center font-mono text-base tracking-widest text-[#0F172A] placeholder:font-sans placeholder:text-sm placeholder:tracking-normal placeholder:text-[#94A3B8] focus:border-[#4F46E5] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]/15 dark:border-[#24324D] dark:bg-[#0E1726] dark:text-[#F8FAFC] dark:focus:border-[#818CF8]"
                />
                {codeError && (
                  <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                    {codeError}
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={isBusy}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#4F46E5] px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#4338CA] disabled:cursor-not-allowed disabled:opacity-60 dark:bg-[#5B52F6] dark:hover:bg-[#4F46E5]"
              >
                <span>Verify &amp; Continue</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>
          )}
        </div>
      )}
    </AuthShell>
  );
}
