'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { HandleSSOCallback, useAuth, useSignUp } from '@clerk/nextjs';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  MailCheck,
  User,
} from 'lucide-react';
import { AuthShell, GoogleLogoIcon } from '@/components/auth/AuthShell';
import {
  DEFAULT_POST_AUTH_URL,
  formatClerkError,
  resolveSafeRedirectUrl,
  splitFullName,
} from '@/lib/authHelpers';

type SignUpStep = 'details' | 'verify_email';

export function SignUpView() {
  const router = useRouter();
  const pathname = usePathname() || '/sign-up';
  const searchParams = useSearchParams();
  const { isLoaded: isAuthLoaded, isSignedIn } = useAuth();
  const { signUp, errors, fetchStatus } = useSignUp();

  const rawRedirect = searchParams.get('redirect_url');
  const safeRedirectUrl = resolveSafeRedirectUrl(rawRedirect, DEFAULT_POST_AUTH_URL);
  const isSsoCallback = pathname.includes('/sso-callback');

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [step, setStep] = useState<SignUpStep>('details');
  const [code, setCode] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);

  const [nameError, setNameError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [oauthPending, setOauthPending] = useState(false);

  const isBusy = fetchStatus === 'fetching' || oauthPending;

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
    if (!signUp) return;
    const { error } = await signUp.finalize({
      navigate: ({ decorateUrl }) => navigateWithDecorate(decorateUrl),
    });
    if (error) {
      setFormError(formatClerkError(error, buildClerkErrorPayload()));
    }
  };

  const handleSignUpProgress = async () => {
    if (!signUp) return;

    if (signUp.status === 'complete') {
      await handleFinalize();
      return;
    }

    if (signUp.unverifiedFields?.includes('email_address')) {
      const { error } = await signUp.verifications.sendEmailCode();
      if (error) {
        setFormError(formatClerkError(error, buildClerkErrorPayload()));
        return;
      }
      setResendCooldown(30);
      setStatusMessage(`Enter the 6-digit verification code sent to ${email.trim()}.`);
      setStep('verify_email');
      return;
    }

    if (signUp.missingFields && signUp.missingFields.length > 0) {
      setFormError(`Please complete the required fields: ${signUp.missingFields.join(', ')}.`);
      return;
    }

    setFormError('Additional verification is required to complete your registration.');
  };

  const handleGoogleSignUp = async () => {
    setFormError(null);
    setStatusMessage(null);
    if (!signUp) {
      setFormError('Authentication service is still initializing. Please try again.');
      return;
    }

    setOauthPending(true);
    try {
      const callbackSuffix =
        safeRedirectUrl !== DEFAULT_POST_AUTH_URL
          ? `?redirect_url=${encodeURIComponent(safeRedirectUrl)}`
          : '';
      const { error } = await signUp.sso({
        strategy: 'oauth_google',
        redirectUrl: safeRedirectUrl,
        redirectCallbackUrl: `/sign-up/sso-callback${callbackSuffix}`,
      });
      if (error) {
        setOauthPending(false);
        setFormError(formatClerkError(error, buildClerkErrorPayload(), 'Unable to start Google Sign-Up.'));
      }
    } catch {
      setOauthPending(false);
      setFormError('Unable to connect to Google authentication right now. Please try again.');
    }
  };

  const handleSignUpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setNameError(null);
    setEmailError(null);
    setPasswordError(null);
    setConfirmError(null);
    setFormError(null);
    setStatusMessage(null);

    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim();
    let hasLocalError = false;

    if (trimmedName.length < 2) {
      setNameError('Please enter your full name.');
      hasLocalError = true;
    }
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setEmailError('Please enter a valid email address.');
      hasLocalError = true;
    }
    if (!password || password.length < 8) {
      setPasswordError('Password must be at least 8 characters long.');
      hasLocalError = true;
    }
    if (!confirmPassword) {
      setConfirmError('Please confirm your password.');
      hasLocalError = true;
    } else if (confirmPassword !== password) {
      setConfirmError('Passwords do not match.');
      hasLocalError = true;
    }

    if (hasLocalError) return;

    if (!signUp) {
      setFormError('Authentication service is initializing. Please wait a moment.');
      return;
    }

    const { firstName, lastName } = splitFullName(trimmedName);
    let { error } = await signUp.password({
      emailAddress: trimmedEmail,
      password,
      ...(firstName ? { firstName } : {}),
      ...(lastName ? { lastName } : {}),
    });

    // If the Clerk instance disables name parameters during sign-up, retry cleanly with email + password
    if (
      error &&
      (error.code === 'form_param_unknown' ||
        error.message?.toLowerCase().includes('first_name') ||
        error.message?.toLowerCase().includes('last_name'))
    ) {
      const retry = await signUp.password({
        emailAddress: trimmedEmail,
        password,
      });
      error = retry.error;
    }

    if (error) {
      setFormError(
        formatClerkError(
          error,
          buildClerkErrorPayload(),
          'Unable to create your account. Please check your details and try again.',
        ),
      );
      return;
    }

    await handleSignUpProgress();
  };

  const handleVerifyEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCodeError(null);
    setFormError(null);

    const cleanCode = code.trim();
    if (!cleanCode) {
      setCodeError('Please enter the 6-digit verification code.');
      return;
    }
    if (!signUp) return;

    const { error } = await signUp.verifications.verifyEmailCode({ code: cleanCode });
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

    await handleSignUpProgress();
  };

  const handleResendCode = async () => {
    if (!signUp || resendCooldown > 0) return;
    setFormError(null);
    const { error } = await signUp.verifications.sendEmailCode();
    if (error) {
      setFormError(formatClerkError(error, buildClerkErrorPayload()));
      return;
    }
    setResendCooldown(30);
    setStatusMessage(`A new verification code was sent to ${email.trim()}.`);
  };

  const handleBackToDetails = async () => {
    setCode('');
    setCodeError(null);
    setFormError(null);
    setStatusMessage(null);
    setStep('details');
    if (signUp) {
      await signUp.reset();
    }
  };

  const signInHref =
    safeRedirectUrl !== DEFAULT_POST_AUTH_URL
      ? `/sign-in?redirect_url=${encodeURIComponent(safeRedirectUrl)}`
      : '/sign-in';

  if (isSsoCallback) {
    return (
      <AuthShell
        headline="Creating Your Account"
        subtitle="Finalizing your Google registration and taking you directly to Products."
      >
        <div className="flex flex-col items-center py-8 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#5B52F6]/15 dark:text-[#818CF8]">
            <Loader2 className="h-6 w-6 animate-spin" />
          </div>
          <h2 className="mt-4 font-display text-xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
            Completing Sign-Up…
          </h2>
          <p className="mt-1.5 text-sm text-[#475569] dark:text-[#94A3B8]">
            Setting up your SSoma account and redirecting to Products.
          </p>
          <div className="mt-4 w-full">
            <HandleSSOCallback
              navigateToApp={({ decorateUrl }) => navigateWithDecorate(decorateUrl)}
              navigateToSignIn={() => router.replace(signInHref)}
              navigateToSignUp={() => router.replace('/sign-up')}
            />
          </div>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      headline="Join SSoma Today"
      subtitle="Create your SSoma account in seconds to purchase verified digital subscriptions with instant delivery."
      highlights={['Instant Order Fulfillment', 'Sifalo Pay Checkout Ready', '24/7 Customer Support']}
    >
      {isAuthLoaded && isSignedIn ? (
        <div className="flex flex-col items-center py-8 text-center">
          <Loader2 className="h-6 w-6 animate-spin text-[#4F46E5] dark:text-[#818CF8]" />
          <p className="mt-3 text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
            You are already signed in. Redirecting to Products…
          </p>
        </div>
      ) : step === 'details' ? (
        <div>
          <div className="text-center">
            <h2 className="font-display text-2xl font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
              Create Account
            </h2>
            <p className="mt-1 text-sm text-[#475569] dark:text-[#94A3B8]">
              Get started with your SSoma account
            </p>
          </div>

          <div className="mt-5">
            <button
              type="button"
              onClick={handleGoogleSignUp}
              disabled={isBusy}
              className="flex h-11 w-full items-center justify-center gap-2.5 rounded-xl border border-[#E2E8F0] bg-white px-4 text-sm font-semibold text-[#0F172A] shadow-xs transition-colors hover:border-[#CBD5E1] hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-60 dark:border-[#24324D] dark:bg-[#0E1726] dark:text-[#F8FAFC] dark:hover:border-[#334669] dark:hover:bg-[#17233A]"
            >
              {oauthPending ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#4F46E5] dark:text-[#818CF8]" />
              ) : (
                <GoogleLogoIcon />
              )}
              <span>Sign up with Google</span>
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

          <form onSubmit={handleSignUpSubmit} noValidate className="space-y-3.5">
            {/* Full Name */}
            <div>
              <label
                htmlFor="signup-name"
                className="mb-1.5 block text-[13px] font-semibold text-[#0F172A] dark:text-[#E2E8F0]"
              >
                Full Name
              </label>
              <div className="relative">
                <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B] dark:text-[#94A3B8]" />
                <input
                  id="signup-name"
                  name="name"
                  type="text"
                  autoComplete="name"
                  required
                  value={fullName}
                  onChange={(e) => {
                    setFullName(e.target.value);
                    if (nameError) setNameError(null);
                    if (formError) setFormError(null);
                  }}
                  placeholder="Ahmed Mohamed"
                  aria-invalid={Boolean(nameError)}
                  className={`h-11 w-full rounded-xl border bg-[#F8FAFC] pl-10 pr-3.5 text-sm text-[#0F172A] placeholder-[#94A3B8] transition-colors focus:bg-white focus:outline-none focus:ring-2 dark:bg-[#0E1726] dark:text-[#F8FAFC] dark:placeholder-[#64748B] dark:focus:bg-[#0B1120] ${
                    nameError
                      ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/20'
                      : 'border-[#E2E8F0] focus:border-[#4F46E5] focus:ring-[#4F46E5]/15 dark:border-[#24324D] dark:focus:border-[#818CF8] dark:focus:ring-[#818CF8]/20'
                  }`}
                />
              </div>
              {nameError && (
                <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                  {nameError}
                </p>
              )}
            </div>

            {/* Email Address */}
            <div>
              <label
                htmlFor="signup-email"
                className="mb-1.5 block text-[13px] font-semibold text-[#0F172A] dark:text-[#E2E8F0]"
              >
                Email Address
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B] dark:text-[#94A3B8]" />
                <input
                  id="signup-email"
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
                htmlFor="signup-password"
                className="mb-1.5 block text-[13px] font-semibold text-[#0F172A] dark:text-[#E2E8F0]"
              >
                Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B] dark:text-[#94A3B8]" />
                <input
                  id="signup-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (passwordError) setPasswordError(null);
                    if (confirmError && confirmPassword === e.target.value) setConfirmError(null);
                    if (formError) setFormError(null);
                  }}
                  placeholder="At least 8 characters"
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

            {/* Confirm Password */}
            <div>
              <label
                htmlFor="signup-confirm-password"
                className="mb-1.5 block text-[13px] font-semibold text-[#0F172A] dark:text-[#E2E8F0]"
              >
                Confirm Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B] dark:text-[#94A3B8]" />
                <input
                  id="signup-confirm-password"
                  name="confirmPassword"
                  type={showConfirmPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    if (confirmError) setConfirmError(null);
                    if (formError) setFormError(null);
                  }}
                  placeholder="Re-enter your password"
                  aria-invalid={Boolean(confirmError)}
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
                  {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {confirmError && (
                <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                  {confirmError}
                </p>
              )}
            </div>

            {/* Required Clerk Smart CAPTCHA mount element when bot protection triggers */}
            <div id="clerk-captcha" />

            <button
              type="submit"
              disabled={isBusy}
              className="mt-1 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#4F46E5] px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#4338CA] disabled:cursor-not-allowed disabled:opacity-60 dark:bg-[#5B52F6] dark:hover:bg-[#4F46E5]"
            >
              {fetchStatus === 'fetching' ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Creating Account…</span>
                </>
              ) : (
                <>
                  <span>Create Account</span>
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>

          <p className="mt-5 text-center text-xs text-[#475569] dark:text-[#94A3B8]">
            Already have an account?{' '}
            <Link
              href={signInHref}
              className="font-semibold text-[#4F46E5] hover:underline dark:text-[#818CF8]"
            >
              Sign In
            </Link>
          </p>
        </div>
      ) : (
        /* Email Verification Code Step */
        <div>
          <button
            type="button"
            onClick={handleBackToDetails}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#475569] transition-colors hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Use a different email</span>
          </button>

          <div className="mt-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#5B52F6]/15 dark:text-[#818CF8]">
              <MailCheck className="h-5 w-5" />
            </div>
            <h2 className="mt-3 font-display text-xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Verify Your Email
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#475569] dark:text-[#94A3B8]">
              {statusMessage || 'Enter the verification code sent to your inbox.'}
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

          <form onSubmit={handleVerifyEmailSubmit} noValidate className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="signup-verify-code"
                className="mb-1.5 block text-[13px] font-semibold text-[#0F172A] dark:text-[#E2E8F0]"
              >
                Verification Code
              </label>
              <input
                id="signup-verify-code"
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
              {fetchStatus === 'fetching' ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Verifying Email…</span>
                </>
              ) : (
                <>
                  <span>Verify &amp; Create Account</span>
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>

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
          </form>
        </div>
      )}
    </AuthShell>
  );
}
