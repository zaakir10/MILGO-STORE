'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { HandleSSOCallback, useAuth, useSignIn } from '@clerk/nextjs';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
} from 'lucide-react';
import { AuthShell, GoogleLogoIcon } from '@/components/auth/AuthShell';
import {
  DEFAULT_POST_AUTH_URL,
  formatClerkError,
  loadRememberedEmail,
  persistRememberedEmail,
  resolveSafeRedirectUrl,
} from '@/lib/authHelpers';

type SignInStep = 'credentials' | 'second_factor' | 'first_factor_code';
type MfaMethod = 'email_code' | 'phone_code' | 'totp' | 'backup_code';

export function SignInView() {
  const router = useRouter();
  const pathname = usePathname() || '/sign-in';
  const searchParams = useSearchParams();
  const { isLoaded: isAuthLoaded, isSignedIn } = useAuth();
  const { signIn, errors, fetchStatus } = useSignIn();

  const rawRedirect = searchParams.get('redirect_url');
  const safeRedirectUrl = resolveSafeRedirectUrl(rawRedirect, DEFAULT_POST_AUTH_URL);
  const isSsoCallback = pathname.includes('/sso-callback');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);

  const [step, setStep] = useState<SignInStep>('credentials');
  const [mfaMethod, setMfaMethod] = useState<MfaMethod>('email_code');
  const [code, setCode] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);

  const [emailError, setEmailError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [oauthPending, setOauthPending] = useState(false);

  const isBusy = fetchStatus === 'fetching' || oauthPending;

  useEffect(() => {
    const saved = loadRememberedEmail();
    if (saved.remembered && saved.email) {
      setEmail(saved.email);
      setRememberMe(true);
    }
  }, []);

  useEffect(() => {
    if (!isSsoCallback && isAuthLoaded && isSignedIn) {
      router.replace(safeRedirectUrl);
    }
  }, [isAuthLoaded, isSignedIn, isSsoCallback, router, safeRedirectUrl]);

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

  const handleFinalize = async () => {
    if (!signIn) return;
    const { error } = await signIn.finalize({
      navigate: ({ decorateUrl }) => navigateWithDecorate(decorateUrl),
    });
    if (error) {
      setFormError(formatClerkError(error, buildClerkErrorPayload()));
    }
  };

  const handleNextSignInStatus = async () => {
    if (!signIn) return;

    if (signIn.status === 'complete') {
      await handleFinalize();
      return;
    }

    if (signIn.status === 'needs_client_trust' || signIn.status === 'needs_second_factor') {
      const strategies = (signIn.supportedSecondFactors ?? []).map((f) => f.strategy);
      if (strategies.includes('email_code')) {
        const { error } = await signIn.mfa.sendEmailCode();
        if (error) {
          setFormError(formatClerkError(error, buildClerkErrorPayload()));
          return;
        }
        setMfaMethod('email_code');
        setResendCooldown(30);
        setStatusMessage('We sent a verification code to your email address.');
        setStep('second_factor');
        return;
      }

      if (strategies.includes('totp')) {
        setMfaMethod('totp');
        setStatusMessage('Enter the 6-digit code from your authenticator app.');
        setStep('second_factor');
        return;
      }

      if (strategies.includes('phone_code')) {
        const { error } = await signIn.mfa.sendPhoneCode();
        if (error) {
          setFormError(formatClerkError(error, buildClerkErrorPayload()));
          return;
        }
        setMfaMethod('phone_code');
        setResendCooldown(30);
        setStatusMessage('We sent a verification code to your phone.');
        setStep('second_factor');
        return;
      }

      if (strategies.includes('backup_code')) {
        setMfaMethod('backup_code');
        setStatusMessage('Enter one of your backup recovery codes.');
        setStep('second_factor');
        return;
      }
    }

    if (signIn.status === 'needs_first_factor') {
      const firstFactors = (signIn.supportedFirstFactors ?? []).map((f) => f.strategy);
      if (firstFactors.includes('email_code')) {
        const { error } = await signIn.emailCode.sendCode();
        if (error) {
          setFormError(formatClerkError(error, buildClerkErrorPayload()));
          return;
        }
        setResendCooldown(30);
        setStatusMessage('We sent a one-time sign-in code to your email.');
        setStep('first_factor_code');
        return;
      }
    }

    if (signIn.status === 'needs_new_password') {
      const query = email.trim() ? `?email=${encodeURIComponent(email.trim())}` : '';
      router.push(`/forgot-password${query}`);
      return;
    }

    setFormError('Additional verification is required to complete sign-in.');
  };

  const handleGoogleSignIn = async () => {
    setFormError(null);
    setStatusMessage(null);
    if (!signIn) {
      setFormError('Authentication service is still initializing. Please try again.');
      return;
    }

    setOauthPending(true);
    try {
      const callbackSuffix =
        safeRedirectUrl !== DEFAULT_POST_AUTH_URL
          ? `?redirect_url=${encodeURIComponent(safeRedirectUrl)}`
          : '';
      const { error } = await signIn.sso({
        strategy: 'oauth_google',
        redirectUrl: safeRedirectUrl,
        redirectCallbackUrl: `/sign-in/sso-callback${callbackSuffix}`,
      });
      if (error) {
        setOauthPending(false);
        setFormError(formatClerkError(error, buildClerkErrorPayload(), 'Unable to start Google Sign-In.'));
      }
    } catch {
      setOauthPending(false);
      setFormError('Unable to connect to Google authentication right now. Please try again.');
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmailError(null);
    setPasswordError(null);
    setFormError(null);
    setStatusMessage(null);

    const trimmedEmail = email.trim();
    let hasLocalError = false;

    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setEmailError('Please enter a valid email address.');
      hasLocalError = true;
    }
    if (!password) {
      setPasswordError('Please enter your password.');
      hasLocalError = true;
    }
    if (hasLocalError) return;

    if (!signIn) {
      setFormError('Authentication service is initializing. Please wait a moment.');
      return;
    }

    persistRememberedEmail(trimmedEmail, rememberMe);

    const { error } = await signIn.password({
      emailAddress: trimmedEmail,
      password,
    });

    if (error) {
      setFormError(
        formatClerkError(
          error,
          buildClerkErrorPayload(),
          'Invalid email address or password. Please try again.',
        ),
      );
      return;
    }

    await handleNextSignInStatus();
  };

  const handleVerifyCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCodeError(null);
    setFormError(null);

    const cleanCode = code.trim();
    if (!cleanCode) {
      setCodeError('Please enter the verification code.');
      return;
    }
    if (!signIn) return;

    let result: { error: { message?: string; longMessage?: string; code?: string } | null };

    if (step === 'first_factor_code') {
      result = await signIn.emailCode.verifyCode({ code: cleanCode });
    } else if (mfaMethod === 'totp') {
      result = await signIn.mfa.verifyTOTP({ code: cleanCode });
    } else if (mfaMethod === 'phone_code') {
      result = await signIn.mfa.verifyPhoneCode({ code: cleanCode });
    } else if (mfaMethod === 'backup_code') {
      result = await signIn.mfa.verifyBackupCode({ code: cleanCode });
    } else {
      result = await signIn.mfa.verifyEmailCode({ code: cleanCode });
    }

    if (result.error) {
      setFormError(
        formatClerkError(result.error, buildClerkErrorPayload(), 'Invalid verification code.'),
      );
      return;
    }

    await handleNextSignInStatus();
  };

  const handleResendCode = async () => {
    if (!signIn || resendCooldown > 0) return;
    setFormError(null);

    const res =
      step === 'first_factor_code'
        ? await signIn.emailCode.sendCode()
        : mfaMethod === 'phone_code'
          ? await signIn.mfa.sendPhoneCode()
          : await signIn.mfa.sendEmailCode();

    if (res.error) {
      setFormError(formatClerkError(res.error, buildClerkErrorPayload()));
      return;
    }

    setResendCooldown(30);
    setStatusMessage('A fresh verification code has been sent.');
  };

  const handleBackToCredentials = async () => {
    setCode('');
    setCodeError(null);
    setFormError(null);
    setStatusMessage(null);
    setStep('credentials');
    if (signIn) {
      await signIn.reset();
    }
  };

  const signUpHref =
    safeRedirectUrl !== DEFAULT_POST_AUTH_URL
      ? `/sign-up?redirect_url=${encodeURIComponent(safeRedirectUrl)}`
      : '/sign-up';

  const forgotHref =
    safeRedirectUrl !== DEFAULT_POST_AUTH_URL
      ? `/forgot-password?redirect_url=${encodeURIComponent(safeRedirectUrl)}`
      : '/forgot-password';

  if (isSsoCallback) {
    return (
      <AuthShell
        headline="Completing Sign-In"
        subtitle="Verifying your Google account and preparing your SSoma marketplace session."
      >
        <div className="flex flex-col items-center py-8 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#5B52F6]/15 dark:text-[#818CF8]">
            <Loader2 className="h-6 w-6 animate-spin" />
          </div>
          <h2 className="mt-4 font-display text-xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
            Signing you in…
          </h2>
          <p className="mt-1.5 text-sm text-[#475569] dark:text-[#94A3B8]">
            Please wait while we redirect you to Products.
          </p>
          <div className="mt-4 w-full">
            <HandleSSOCallback
              navigateToApp={({ decorateUrl }) => navigateWithDecorate(decorateUrl)}
              navigateToSignIn={() => router.replace('/sign-in')}
              navigateToSignUp={() => router.replace(signUpHref)}
            />
          </div>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      headline="Welcome Back!"
      subtitle="Sign in to your SSoma account to browse verified digital products and instant subscriptions."
      highlights={['Secure & Fast Access', 'Instant Digital Delivery', 'Live Order & Wallet Tracking']}
    >
      {isAuthLoaded && isSignedIn ? (
        <div className="flex flex-col items-center py-8 text-center">
          <Loader2 className="h-6 w-6 animate-spin text-[#4F46E5] dark:text-[#818CF8]" />
          <p className="mt-3 text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
            You are already signed in. Redirecting to Products…
          </p>
        </div>
      ) : step === 'credentials' ? (
        <div>
          <div className="text-center">
            <h2 className="font-display text-2xl font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
              Sign In
            </h2>
            <p className="mt-1 text-sm text-[#475569] dark:text-[#94A3B8]">
              Access your SSoma account
            </p>
          </div>

          <div className="mt-6">
            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={isBusy}
              className="flex h-11 w-full items-center justify-center gap-2.5 rounded-xl border border-[#E2E8F0] bg-white px-4 text-sm font-semibold text-[#0F172A] shadow-xs transition-colors hover:border-[#CBD5E1] hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-60 dark:border-[#24324D] dark:bg-[#0E1726] dark:text-[#F8FAFC] dark:hover:border-[#334669] dark:hover:bg-[#17233A]"
            >
              {oauthPending ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#4F46E5] dark:text-[#818CF8]" />
              ) : (
                <GoogleLogoIcon />
              )}
              <span>Continue with Google</span>
            </button>
          </div>

          <div className="relative my-5 flex items-center">
            <div className="h-px flex-1 bg-[#E2E8F0] dark:bg-[#24324D]" />
            <span className="px-3 text-xs font-medium uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
              or
            </span>
            <div className="h-px flex-1 bg-[#E2E8F0] dark:bg-[#24324D]" />
          </div>

          {formError && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <form onSubmit={handlePasswordSubmit} noValidate className="space-y-4">
            {/* Email Address */}
            <div>
              <label
                htmlFor="signin-email"
                className="mb-1.5 block text-[13px] font-semibold text-[#0F172A] dark:text-[#E2E8F0]"
              >
                Email Address
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B] dark:text-[#94A3B8]" />
                <input
                  id="signin-email"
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

            {/* Password */}
            <div>
              <label
                htmlFor="signin-password"
                className="mb-1.5 block text-[13px] font-semibold text-[#0F172A] dark:text-[#E2E8F0]"
              >
                Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B] dark:text-[#94A3B8]" />
                <input
                  id="signin-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (passwordError) setPasswordError(null);
                    if (formError) setFormError(null);
                  }}
                  placeholder="Enter your password"
                  aria-invalid={Boolean(passwordError)}
                  className={`h-11 w-full rounded-xl border bg-[#F8FAFC] pl-10 pr-11 text-sm text-[#0F172A] placeholder-[#94A3B8] transition-colors focus:bg-white focus:outline-none focus:ring-2 dark:bg-[#0E1726] dark:text-[#F8FAFC] dark:placeholder-[#64748B] dark:focus:bg-[#0B1120] ${
                    passwordError
                      ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/20'
                      : 'border-[#E2E8F0] focus:border-[#4F46E5] focus:ring-[#4F46E5]/15 dark:border-[#24324D] dark:focus:border-[#818CF8] dark:focus:ring-[#818CF8]/20'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  title={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-[#64748B] transition-colors hover:bg-[#E2E8F0]/60 hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#1E293B] dark:hover:text-[#F8FAFC]"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {passwordError && (
                <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                  {passwordError}
                </p>
              )}
            </div>

            {/* Remember Me + Forgot Password */}
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <label className="inline-flex cursor-pointer select-none items-center gap-2 text-xs font-medium text-[#475569] dark:text-[#94A3B8]">
                <span className="relative flex h-4 w-4 items-center justify-center">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setRememberMe(next);
                      persistRememberedEmail(email, next);
                    }}
                    className="peer sr-only"
                  />
                  <span className="flex h-4 w-4 items-center justify-center rounded border border-[#CBD5E1] bg-white transition-colors peer-checked:border-[#4F46E5] peer-checked:bg-[#4F46E5] peer-focus-visible:ring-2 peer-focus-visible:ring-[#4F46E5]/30 dark:border-[#334669] dark:bg-[#0E1726] dark:peer-checked:border-[#5B52F6] dark:peer-checked:bg-[#5B52F6]">
                    {rememberMe && <Check className="h-3 w-3 text-white" strokeWidth={3} />}
                  </span>
                </span>
                <span>Remember me</span>
              </label>

              <Link
                href={forgotHref}
                className="text-xs font-semibold text-[#4F46E5] transition-colors hover:text-[#4338CA] hover:underline dark:text-[#818CF8] dark:hover:text-[#A5B4FC]"
              >
                Forgot password?
              </Link>
            </div>

            <button
              type="submit"
              disabled={isBusy}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#4F46E5] px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#4338CA] disabled:cursor-not-allowed disabled:opacity-60 dark:bg-[#5B52F6] dark:hover:bg-[#4F46E5]"
            >
              {fetchStatus === 'fetching' ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Signing In…</span>
                </>
              ) : (
                <>
                  <span>Sign In</span>
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>

          <p className="mt-6 text-center text-xs text-[#475569] dark:text-[#94A3B8]">
            Don&apos;t have an account?{' '}
            <Link
              href={signUpHref}
              className="font-semibold text-[#4F46E5] hover:underline dark:text-[#818CF8]"
            >
              Create an Account
            </Link>
          </p>
        </div>
      ) : (
        /* Second Factor / Device Trust / Email Code Verification */
        <div>
          <button
            type="button"
            onClick={handleBackToCredentials}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#475569] transition-colors hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Sign In</span>
          </button>

          <div className="mt-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#5B52F6]/15 dark:text-[#818CF8]">
              <KeyRound className="h-5 w-5" />
            </div>
            <h2 className="mt-3 font-display text-xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Verify Your Identity
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#475569] dark:text-[#94A3B8]">
              {statusMessage || 'Enter the verification code to complete your sign-in.'}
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

          <form onSubmit={handleVerifyCodeSubmit} noValidate className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="signin-verify-code"
                className="mb-1.5 block text-[13px] font-semibold text-[#0F172A] dark:text-[#E2E8F0]"
              >
                {mfaMethod === 'backup_code' ? 'Backup Code' : 'Verification Code'}
              </label>
              <input
                id="signin-verify-code"
                type="text"
                inputMode={mfaMethod === 'backup_code' ? 'text' : 'numeric'}
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => {
                  setCode(e.target.value);
                  if (codeError) setCodeError(null);
                  if (formError) setFormError(null);
                }}
                placeholder={mfaMethod === 'backup_code' ? 'Enter backup code' : 'Enter 6-digit code'}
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
              {fetchStatus === 'fetching' ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Verifying…</span>
                </>
              ) : (
                <>
                  <span>Verify &amp; Continue</span>
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>

            {(step === 'first_factor_code' ||
              mfaMethod === 'email_code' ||
              mfaMethod === 'phone_code') && (
              <div className="text-center">
                <button
                  type="button"
                  onClick={handleResendCode}
                  disabled={resendCooldown > 0 || isBusy}
                  className="text-xs font-semibold text-[#4F46E5] hover:underline disabled:cursor-not-allowed disabled:opacity-50 dark:text-[#818CF8]"
                >
                  {resendCooldown > 0
                    ? `Resend code in ${resendCooldown}s`
                    : 'Resend verification code'}
                </button>
              </div>
            )}
          </form>
        </div>
      )}
    </AuthShell>
  );
}
