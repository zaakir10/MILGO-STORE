'use client';

import React, { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { CheckCircle2, Mail, MessageSquare, Send } from 'lucide-react';
import { SitePageHeader } from '@/components/layout/SitePageHeader';
import { apiFetch, ApiClientError } from '@/lib/api';
import { CUSTOMER_BOT_USERNAME } from '@/lib/env';

const ContactSchema = z.object({
  name: z.string().trim().min(2, 'Please enter your name (at least 2 characters)').max(100),
  email: z.string().trim().email('Please enter a valid email address').max(160),
  subject: z.string().trim().min(3, 'Subject must be at least 3 characters').max(160),
  message: z.string().trim().min(10, 'Message must be at least 10 characters').max(2000),
});

type ContactFormValues = z.infer<typeof ContactSchema>;

export default function ContactPage() {
  const [submitted, setSubmitted] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<ContactFormValues>({
    resolver: zodResolver(ContactSchema),
  });

  async function onSubmit(values: ContactFormValues) {
    setServerError(null);
    try {
      await apiFetch('/contact', {
        method: 'POST',
        body: values,
      });
      setSubmitted(true);
      reset();
    } catch (err) {
      setServerError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to send your message right now. Please try again or reach us via Telegram.',
      );
    }
  }

  return (
    <div className="ssoma-container py-12 sm:py-16">
      <SitePageHeader
        breadcrumbs={[{ label: 'Home', href: '/' }, { label: 'Contact' }]}
        eyebrow="Customer Care"
        title="Contact SSoma Support"
        subtitle="Need assistance with payment verification, order delivery, or commercial inquiries? Our operations team monitors tickets across web and Telegram."
      />

      <div className="mt-10 grid grid-cols-1 gap-10 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-5">
          <div className="ssoma-card flex items-start gap-3.5 p-5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
              <Mail className="h-5 w-5" />
            </span>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
                Email Support Desk
              </p>
              <p className="mt-1 text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                support@ssoma.store
              </p>
            </div>
          </div>

          <div className="ssoma-card flex items-start gap-3.5 p-5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
              <Send className="h-5 w-5" />
            </span>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
                Official Telegram Storefront
              </p>
              <a
                href={`https://t.me/${CUSTOMER_BOT_USERNAME}`}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1 inline-block text-sm font-semibold text-[#4F46E5] hover:underline dark:text-[#818CF8]"
              >
                @{CUSTOMER_BOT_USERNAME}
              </a>
            </div>
          </div>

          <div className="ssoma-card flex items-start gap-3.5 p-5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
              <MessageSquare className="h-5 w-5" />
            </span>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Security Reminder
              </p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Include your SSoma Order Code (e.g.{' '}
                <code className="font-semibold text-[#0F172A] dark:text-slate-200">SSM-...</code>)
                for order inquiries. SSoma staff will never ask for your account password.
              </p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-7">
          <div className="ssoma-card p-6 sm:p-8">
            {submitted ? (
              <div className="py-8 text-center">
                <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600 dark:text-emerald-400" />
                <h2 className="mt-4 text-xl font-bold text-[#0F172A] dark:text-slate-100">
                  Inquiry Received
                </h2>
                <p className="mx-auto mt-2 max-w-md text-sm text-slate-600 dark:text-slate-400">
                  Thank you for contacting SSoma. Our operations team has received your inquiry and
                  will respond to your email shortly.
                </p>
                <button
                  type="button"
                  onClick={() => setSubmitted(false)}
                  className="ssoma-btn-outline mt-6"
                >
                  Send Another Message
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit(onSubmit)} className="space-y-5" noValidate>
                <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                  <div>
                    <label htmlFor="name" className="ssoma-label">
                      Full Name
                    </label>
                    <input
                      id="name"
                      type="text"
                      placeholder="Your name"
                      {...register('name')}
                      className="ssoma-input"
                    />
                    {errors.name && (
                      <p className="mt-1 text-xs font-medium text-red-600 dark:text-red-400">
                        {errors.name.message}
                      </p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="email" className="ssoma-label">
                      Email Address
                    </label>
                    <input
                      id="email"
                      type="email"
                      placeholder="you@example.com"
                      {...register('email')}
                      className="ssoma-input"
                    />
                    {errors.email && (
                      <p className="mt-1 text-xs font-medium text-red-600 dark:text-red-400">
                        {errors.email.message}
                      </p>
                    )}
                  </div>
                </div>

                <div>
                  <label htmlFor="subject" className="ssoma-label">
                    Subject / Order Code
                  </label>
                  <input
                    id="subject"
                    type="text"
                    placeholder="Order assistance or product inquiry"
                    {...register('subject')}
                    className="ssoma-input"
                  />
                  {errors.subject && (
                    <p className="mt-1 text-xs font-medium text-red-600 dark:text-red-400">
                      {errors.subject.message}
                    </p>
                  )}
                </div>

                <div>
                  <label htmlFor="message" className="ssoma-label">
                    Message
                  </label>
                  <textarea
                    id="message"
                    rows={5}
                    placeholder="Describe how our team can help..."
                    {...register('message')}
                    className="ssoma-input"
                  />
                  {errors.message && (
                    <p className="mt-1 text-xs font-medium text-red-600 dark:text-red-400">
                      {errors.message.message}
                    </p>
                  )}
                </div>

                {serverError && (
                  <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
                    {serverError}
                  </div>
                )}

                <button type="submit" disabled={isSubmitting} className="ssoma-btn-primary w-full">
                  {isSubmitting ? 'Sending Inquiry...' : 'Submit Inquiry'}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
