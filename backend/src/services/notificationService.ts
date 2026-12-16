import nodemailer from 'nodemailer';
import { Types } from 'mongoose';
import { env, readiness } from '../config/env.js';
import { isDbConnected } from '../config/db.js';
import {
  Notification,
  Order,
  Settings,
  TelegramAccount,
  User,
  type NotificationDoc,
  type NotificationType,
} from '../models/index.js';
import { logger } from '../utils/logger.js';
import { AppError } from '../utils/errors.js';
import { pageParams, type Paged } from '../utils/domain.js';

export interface NotifyInput {
  userClerkId: string; // customer clerkUserId or 'ADMIN'
  orderCode?: string;
  type: NotificationType;
  title: string;
  body: string;
}

export type OrderEmailTemplateKey =
  | 'MANUAL_FULFILLMENT_STARTED'
  | 'ORDER_COMPLETED'
  | 'REFUND_PROCESSED';

export interface OrderEmailPayload {
  orderCode: string;
  userClerkId: string;
  customerEmail?: string | null;
  customerName?: string | null;
  productName: string;
  orderStatus: string;
  templateKey: OrderEmailTemplateKey;
  deliverySummary?: string | null;
  deliveryInstructions?: string | null;
  refundAmountMinor?: number | null;
  currency?: string;
  refundReason?: string | null;
}

export interface SmtpMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

type SmtpSenderFn = (msg: SmtpMessage) => Promise<void>;
let smtpSenderOverride: SmtpSenderFn | undefined;

export function setSmtpSenderForTest(fn: SmtpSenderFn | undefined) {
  if (env.NODE_ENV !== 'test') {
    throw new Error('setSmtpSenderForTest is only allowed when NODE_ENV=test');
  }
  smtpSenderOverride = fn;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMoney(amountMinor: number, currency = 'USD'): string {
  return `$${(Number(amountMinor || 0) / 100).toFixed(2)} ${currency}`;
}

async function resolveSupportContact(): Promise<{ siteName: string; supportEmail: string; supportTelegram: string }> {
  const fallback = {
    siteName: 'SSOM',
    supportEmail: 'support@ssoma.store',
    supportTelegram: '@SSomaSupport',
  };
  if (!isDbConnected()) return fallback;
  const s = await Settings.findOne({ key: 'global' })
    .select('siteName supportEmail supportTelegram')
    .lean()
    .catch(() => null);
  return {
    siteName: s?.siteName || fallback.siteName,
    supportEmail: s?.supportEmail || fallback.supportEmail,
    supportTelegram: s?.supportTelegram || fallback.supportTelegram,
  };
}

function renderOrderEmailTemplate(
  payload: OrderEmailPayload,
  support: { siteName: string; supportEmail: string; supportTelegram: string },
): {
  notificationType: NotificationType;
  inAppTitle: string;
  inAppBody: string;
  subject: string;
  text: string;
  html: string;
} {
  const customerLabel = payload.customerName?.trim() || 'Valued Customer';
  const orderUrl = `${env.FRONTEND_URL.replace(/\/$/, '')}/dashboard/orders/${encodeURIComponent(payload.orderCode)}`;
  const supportFooterText = `Need help? Contact ${support.siteName} Support at ${support.supportEmail} or ${support.supportTelegram}.`;
  const supportFooterHtml = `<p style="margin:20px 0 0;font-size:12px;color:#64748b;">Need help? Contact ${escapeHtml(
    support.siteName,
  )} Support at <a href="mailto:${escapeHtml(support.supportEmail)}" style="color:#4F46E5;">${escapeHtml(
    support.supportEmail,
  )}</a> or ${escapeHtml(support.supportTelegram)}.</p>`;

  if (payload.templateKey === 'MANUAL_FULFILLMENT_STARTED') {
    const subject = `${support.siteName} — Order ${payload.orderCode} Manual Processing Started`;
    const inAppTitle = 'Manual Order Fulfillment Started';
    const inAppBody = `Your order ${payload.orderCode} (${payload.productName}) is being processed manually by our fulfillment team. Status: ${payload.orderStatus}.`;
    const text = [
      `Hello ${customerLabel},`,
      '',
      `Your payment for order ${payload.orderCode} (${payload.productName}) was received, and an administrator has started fulfilling your order manually.`,
      `Order ID: ${payload.orderCode}`,
      `Product: ${payload.productName}`,
      `Order Status: ${payload.orderStatus}`,
      '',
      `You can track live updates here: ${orderUrl}`,
      '',
      supportFooterText,
    ].join('\n');
    const html = `
      <div style="font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#F9F9F9;color:#121212;border-radius:12px;">
        <div style="background:#121212;color:#F9F9F9;padding:18px 22px;border-radius:10px 10px 0 0;border-bottom:3px solid #D4AF37;">
          <strong style="font-size:16px;letter-spacing:0.04em;">${escapeHtml(support.siteName)} Order Update</strong>
        </div>
        <div style="background:#FFFFFF;padding:24px;border:1px solid #E2E8F0;border-top:none;border-radius:0 0 10px 10px;">
          <p style="margin:0 0 12px;">Hello <strong>${escapeHtml(customerLabel)}</strong>,</p>
          <p style="margin:0 0 16px;color:#334155;">Our fulfillment team has started preparing your order manually. No additional payment is needed.</p>
          <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;padding:14px;font-size:13px;">
            <p style="margin:0 0 6px;"><strong>Order ID:</strong> ${escapeHtml(payload.orderCode)}</p>
            <p style="margin:0 0 6px;"><strong>Product:</strong> ${escapeHtml(payload.productName)}</p>
            <p style="margin:0;"><strong>Status:</strong> ${escapeHtml(payload.orderStatus)}</p>
          </div>
          <p style="margin:18px 0 0;"><a href="${escapeHtml(orderUrl)}" style="display:inline-block;background:#4F46E5;color:#FFFFFF;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;font-size:13px;">Track Order</a></p>
          ${supportFooterHtml}
        </div>
      </div>
    `;
    return {
      notificationType: 'ORDER_MANUAL_REVIEW',
      inAppTitle,
      inAppBody,
      subject,
      text,
      html,
    };
  }

  if (payload.templateKey === 'REFUND_PROCESSED') {
    const amountLabel = formatMoney(payload.refundAmountMinor ?? 0, payload.currency ?? 'USD');
    const subject = `${support.siteName} — Refund Processed for Order ${payload.orderCode}`;
    const inAppTitle = 'Order Refund Processed';
    const inAppBody = `Your order ${payload.orderCode} (${payload.productName}) has been refunded (${amountLabel}) to your SSOM Wallet.`;
    const text = [
      `Hello ${customerLabel},`,
      '',
      `A refund has been processed for your order ${payload.orderCode}.`,
      `Order ID: ${payload.orderCode}`,
      `Product: ${payload.productName}`,
      `Order Status: ${payload.orderStatus}`,
      `Refund Amount: ${amountLabel}`,
      ...(payload.refundReason ? [`Reason: ${payload.refundReason}`] : []),
      '',
      `The funds have been credited to your SSOM Wallet: ${orderUrl}`,
      '',
      supportFooterText,
    ].join('\n');
    const html = `
      <div style="font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#F9F9F9;color:#121212;border-radius:12px;">
        <div style="background:#121212;color:#F9F9F9;padding:18px 22px;border-radius:10px 10px 0 0;border-bottom:3px solid #D4AF37;">
          <strong style="font-size:16px;letter-spacing:0.04em;">${escapeHtml(support.siteName)} Refund Confirmation</strong>
        </div>
        <div style="background:#FFFFFF;padding:24px;border:1px solid #E2E8F0;border-top:none;border-radius:0 0 10px 10px;">
          <p style="margin:0 0 12px;">Hello <strong>${escapeHtml(customerLabel)}</strong>,</p>
          <p style="margin:0 0 16px;color:#334155;">Your refund has been completed and credited to your SSOM Wallet.</p>
          <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;padding:14px;font-size:13px;">
            <p style="margin:0 0 6px;"><strong>Order ID:</strong> ${escapeHtml(payload.orderCode)}</p>
            <p style="margin:0 0 6px;"><strong>Product:</strong> ${escapeHtml(payload.productName)}</p>
            <p style="margin:0 0 6px;"><strong>Status:</strong> ${escapeHtml(payload.orderStatus)}</p>
            <p style="margin:0 0 6px;"><strong>Refunded Amount:</strong> ${escapeHtml(amountLabel)}</p>
            ${
              payload.refundReason
                ? `<p style="margin:0;"><strong>Note:</strong> ${escapeHtml(payload.refundReason)}</p>`
                : ''
            }
          </div>
          <p style="margin:18px 0 0;"><a href="${escapeHtml(orderUrl)}" style="display:inline-block;background:#4F46E5;color:#FFFFFF;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;font-size:13px;">View Order &amp; Wallet</a></p>
          ${supportFooterHtml}
        </div>
      </div>
    `;
    return {
      notificationType: 'PAYMENT_REFUNDED',
      inAppTitle,
      inAppBody,
      subject,
      text,
      html,
    };
  }

  // ORDER_COMPLETED
  const subject = `${support.siteName} — Your Order ${payload.orderCode} Is Ready`;
  const inAppTitle = 'Order Completed & Delivery Ready';
  const inAppBody = `Your order ${payload.orderCode} (${payload.productName}) has been fulfilled. Open your Order Vault to view your delivery details.`;
  const text = [
    `Hello ${customerLabel},`,
    '',
    `Great news! Your order ${payload.orderCode} (${payload.productName}) has been completed and is ready.`,
    `Order ID: ${payload.orderCode}`,
    `Product: ${payload.productName}`,
    `Order Status: ${payload.orderStatus}`,
    ...(payload.deliverySummary ? [`Delivery Details: ${payload.deliverySummary}`] : []),
    ...(payload.deliveryInstructions ? [`Instructions: ${payload.deliveryInstructions}`] : []),
    '',
    `Access your encrypted order vault anytime here: ${orderUrl}`,
    '',
    supportFooterText,
  ].join('\n');
  const html = `
    <div style="font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#F9F9F9;color:#121212;border-radius:12px;">
      <div style="background:#121212;color:#F9F9F9;padding:18px 22px;border-radius:10px 10px 0 0;border-bottom:3px solid #D4AF37;">
        <strong style="font-size:16px;letter-spacing:0.04em;">${escapeHtml(support.siteName)} Delivery Ready</strong>
      </div>
      <div style="background:#FFFFFF;padding:24px;border:1px solid #E2E8F0;border-top:none;border-radius:0 0 10px 10px;">
        <p style="margin:0 0 12px;">Hello <strong>${escapeHtml(customerLabel)}</strong>,</p>
        <p style="margin:0 0 16px;color:#334155;">Your order has been fulfilled and delivered to your SSOM account.</p>
        <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;padding:14px;font-size:13px;">
          <p style="margin:0 0 6px;"><strong>Order ID:</strong> ${escapeHtml(payload.orderCode)}</p>
          <p style="margin:0 0 6px;"><strong>Product:</strong> ${escapeHtml(payload.productName)}</p>
          <p style="margin:0 0 6px;"><strong>Status:</strong> ${escapeHtml(payload.orderStatus)}</p>
          ${
            payload.deliverySummary
              ? `<p style="margin:6px 0 0;"><strong>Delivery Summary:</strong> ${escapeHtml(payload.deliverySummary)}</p>`
              : ''
          }
          ${
            payload.deliveryInstructions
              ? `<p style="margin:6px 0 0;"><strong>Instructions:</strong> ${escapeHtml(payload.deliveryInstructions)}</p>`
              : ''
          }
        </div>
        <p style="margin:18px 0 0;"><a href="${escapeHtml(orderUrl)}" style="display:inline-block;background:#4F46E5;color:#FFFFFF;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;font-size:13px;">Open Encrypted Delivery Vault</a></p>
        ${supportFooterHtml}
      </div>
    </div>
  `;

  return {
    notificationType: 'ORDER_MANUAL_FULFILLED',
    inAppTitle,
    inAppBody,
    subject,
    text,
    html,
  };
}

/**
 * Sends a structured order lifecycle notification + SMTP email after DB commit.
 * If email sending fails, logs cleanly and marks `emailStatus: 'RETRY_QUEUED'` on
 * both Notification and Order without rolling back any committed fulfillment or refund.
 */
export async function sendOrderLifecycleEmail(payload: OrderEmailPayload): Promise<{
  notification: NotificationDoc | null;
  emailStatus: 'NOT_APPLICABLE' | 'SENT' | 'RETRY_QUEUED';
  errorMessage?: string;
}> {
  const support = await resolveSupportContact();
  const tpl = renderOrderEmailTemplate(payload, support);

  let recipientEmail = payload.customerEmail?.trim().toLowerCase() || '';
  if (!recipientEmail && isDbConnected()) {
    const u = await User.findOne({ clerkUserId: payload.userClerkId }).select('email fullName').lean();
    if (u?.email) recipientEmail = u.email.trim().toLowerCase();
    if (!payload.customerName && u?.fullName) {
      payload.customerName = u.fullName;
    }
  }

  const channels: string[] = ['website'];
  if (readiness.customerBotPush() && isDbConnected()) {
    try {
      const tgAcc = await TelegramAccount.findOne({ clerkUserId: payload.userClerkId });
      const targetChatId = tgAcc?.tgChatId || tgAcc?.tgUserId;
      if (targetChatId) {
        const sent = await sendTelegramPush(
          env.CUSTOMER_BOT_TOKEN,
          targetChatId,
          `${support.siteName} Update — ${tpl.inAppTitle}\n\n${tpl.inAppBody}`,
        );
        if (sent) channels.push('telegram');
      }
    } catch (err) {
      logger.warn({ err, orderCode: payload.orderCode }, 'Telegram push skipped during lifecycle email');
    }
  }

  let emailStatus: 'NOT_APPLICABLE' | 'SENT' | 'RETRY_QUEUED' = 'NOT_APPLICABLE';
  let emailLastError: string | undefined;
  let emailSentAt: Date | undefined;
  let emailNextRetryAt: Date | undefined;
  let emailAttempts = 0;

  const canSendEmail = Boolean(recipientEmail && (smtpSenderOverride || (readiness.smtp() && env.NODE_ENV !== 'test')));
  if (canSendEmail) {
    emailAttempts = 1;
    try {
      await sendSmtpEmail(recipientEmail, tpl.subject, tpl.text, tpl.html);
      emailStatus = 'SENT';
      emailSentAt = new Date();
      channels.push('email');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SMTP delivery failed';
      emailStatus = 'RETRY_QUEUED';
      emailLastError = msg;
      emailNextRetryAt = new Date(Date.now() + 60_000);
      logger.error(
        { orderCode: payload.orderCode, templateKey: payload.templateKey, err: msg },
        'Order lifecycle email failed; queued safely for retry without rolling back order',
      );
    }
  }

  if (!isDbConnected()) {
    return { notification: null, emailStatus, errorMessage: emailLastError };
  }

  const notification = await Notification.create({
    userClerkId: payload.userClerkId,
    orderCode: payload.orderCode,
    type: tpl.notificationType,
    title: tpl.inAppTitle,
    body: tpl.inAppBody,
    isRead: false,
    channels,
    emailTo: recipientEmail || undefined,
    emailSubject: tpl.subject,
    emailStatus,
    emailAttempts,
    emailLastError,
    emailSentAt,
    emailNextRetryAt,
    emailTemplateKey: payload.templateKey,
  }).catch((err) => {
    logger.error({ err, orderCode: payload.orderCode }, 'Failed to persist lifecycle Notification record');
    return null;
  });

  await Order.updateOne(
    { orderCode: payload.orderCode },
    {
      $set: {
        emailNotificationStatus: emailStatus === 'NOT_APPLICABLE' ? 'NONE' : emailStatus,
      },
    },
  ).catch(() => undefined);

  return { notification, emailStatus, errorMessage: emailLastError };
}

/**
 * Safely retries queued or failed email notifications for an order without ever
 * re-executing fulfillment or duplicating deliveries.
 */
export async function retryOrderEmailNotification(orderCode: string): Promise<{
  orderCode: string;
  retriedCount: number;
  sentCount: number;
  failedCount: number;
  emailNotificationStatus: string;
  lastError?: string | null;
}> {
  const cleanCode = orderCode.trim().toUpperCase();
  const order = await Order.findOne({ orderCode: cleanCode }).lean();
  if (!order) throw AppError.notFound('Order not found');

  const queued = await Notification.find({
    orderCode: cleanCode,
    emailStatus: { $in: ['RETRY_QUEUED', 'FAILED', 'PENDING'] },
  }).sort({ createdAt: -1 });

  let retriedCount = 0;
  let sentCount = 0;
  let failedCount = 0;
  let lastError: string | null = null;

  const user = await User.findOne({ clerkUserId: order.userClerkId }).select('email fullName').lean();
  const support = await resolveSupportContact();

  if (queued.length === 0) {
    // Allow explicit manual resend of completion or refund confirmation when no queued record exists
    if (order.status === 'COMPLETED' || order.status === 'DELIVERED' || order.status === 'REFUNDED') {
      const templateKey: OrderEmailTemplateKey =
        order.status === 'REFUNDED' ? 'REFUND_PROCESSED' : 'ORDER_COMPLETED';
      const resend = await sendOrderLifecycleEmail({
        orderCode: order.orderCode,
        userClerkId: order.userClerkId,
        customerEmail: order.customerEmail ?? user?.email ?? null,
        customerName: user?.fullName ?? null,
        productName: order.productName,
        orderStatus: order.status,
        templateKey,
        refundAmountMinor: order.status === 'REFUNDED' ? order.amount : undefined,
        currency: order.currency,
        refundReason: order.refundReason ?? null,
      });
      return {
        orderCode: cleanCode,
        retriedCount: 1,
        sentCount: resend.emailStatus === 'SENT' ? 1 : 0,
        failedCount: resend.emailStatus === 'RETRY_QUEUED' ? 1 : 0,
        emailNotificationStatus: resend.emailStatus,
        lastError: resend.errorMessage ?? null,
      };
    }

    return {
      orderCode: cleanCode,
      retriedCount: 0,
      sentCount: 0,
      failedCount: 0,
      emailNotificationStatus: order.emailNotificationStatus ?? 'NONE',
      lastError: null,
    };
  }

  for (const note of queued) {
    retriedCount++;
    const targetEmail = note.emailTo || order.customerEmail || user?.email || '';
    if (!targetEmail) {
      failedCount++;
      lastError = 'Customer email address is missing on account and order';
      note.emailAttempts = (note.emailAttempts ?? 0) + 1;
      note.emailStatus = 'FAILED';
      note.emailLastError = lastError;
      await note.save();
      continue;
    }

    const templateKey = (note.emailTemplateKey as OrderEmailTemplateKey) || (
      order.status === 'REFUNDED'
        ? 'REFUND_PROCESSED'
        : order.status === 'MANUAL_REVIEW' || order.status === 'MANUAL_FULFILLING'
          ? 'MANUAL_FULFILLMENT_STARTED'
          : 'ORDER_COMPLETED'
    );

    const rendered = renderOrderEmailTemplate(
      {
        orderCode: order.orderCode,
        userClerkId: order.userClerkId,
        customerEmail: targetEmail,
        customerName: user?.fullName ?? null,
        productName: order.productName,
        orderStatus: order.status,
        templateKey,
        refundAmountMinor: order.amount,
        currency: order.currency,
        refundReason: order.refundReason ?? null,
      },
      support,
    );

    try {
      await sendSmtpEmail(targetEmail, rendered.subject, rendered.text, rendered.html);
      note.emailAttempts = (note.emailAttempts ?? 0) + 1;
      note.emailStatus = 'SENT';
      note.emailSentAt = new Date();
      note.emailLastError = undefined;
      note.emailNextRetryAt = undefined;
      if (!note.channels.includes('email')) note.channels.push('email');
      await note.save();
      sentCount++;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SMTP retry failed';
      lastError = msg;
      note.emailAttempts = (note.emailAttempts ?? 0) + 1;
      note.emailStatus = 'RETRY_QUEUED';
      note.emailLastError = msg;
      note.emailNextRetryAt = new Date(Date.now() + 120_000);
      await note.save();
      failedCount++;
    }
  }

  const nextOrderEmailStatus = failedCount === 0 && sentCount > 0 ? 'SENT' : 'RETRY_QUEUED';
  await Order.updateOne(
    { orderCode: cleanCode },
    { $set: { emailNotificationStatus: nextOrderEmailStatus } },
  );

  return {
    orderCode: cleanCode,
    retriedCount,
    sentCount,
    failedCount,
    emailNotificationStatus: nextOrderEmailStatus,
    lastError,
  };
}

/**
 * Multi-channel notification dispatcher (Website + Telegram + SMTP Email).
 *
 * SECURITY RULE:
 * Never pass passwords, READY_ACCOUNT credentials, coupons, or API keys into `body`.
 * Notifications only alert the user and direct them to retrieve their encrypted
 * digital delivery inside their authenticated dashboard or private linked Telegram chat.
 */
export async function dispatchNotification(input: NotifyInput): Promise<NotificationDoc | null> {
  const channels: string[] = ['website'];

  // 1. Telegram push (non-blocking, safe text only)
  try {
    if (input.userClerkId === 'ADMIN' && readiness.adminBotPush() && isDbConnected()) {
      const adminTgAccounts = await TelegramAccount.find({ isAdminAllowed: true });
      for (const acc of adminTgAccounts) {
        const sent = await sendTelegramPush(
          env.ADMIN_BOT_TOKEN,
          acc.tgUserId,
          `[SSoma Admin] ${input.title}\n\n${input.body}`,
        );
        if (sent && !channels.includes('telegram')) channels.push('telegram');
      }
    } else if (input.userClerkId !== 'ADMIN' && readiness.customerBotPush() && isDbConnected()) {
      const tgAcc = await TelegramAccount.findOne({ clerkUserId: input.userClerkId });
      const targetChatId = tgAcc?.tgChatId || tgAcc?.tgUserId;
      if (targetChatId) {
        const sent = await sendTelegramPush(
          env.CUSTOMER_BOT_TOKEN,
          targetChatId,
          `SSoma Update — ${input.title}\n\n${input.body}`,
        );
        if (sent) channels.push('telegram');
      }
    }
  } catch (err) {
    logger.warn({ err, type: input.type }, 'Telegram notification push skipped');
  }

  // 2. Email push via SMTP (non-blocking, when configured)
  let emailTo: string | undefined;
  let emailStatus: 'NOT_APPLICABLE' | 'SENT' | 'RETRY_QUEUED' = 'NOT_APPLICABLE';
  let emailLastError: string | undefined;
  let emailSentAt: Date | undefined;
  try {
    if (input.userClerkId !== 'ADMIN' && isDbConnected() && (smtpSenderOverride || readiness.smtp())) {
      const user = await User.findOne({ clerkUserId: input.userClerkId });
      if (user?.email) {
        emailTo = user.email;
        const sent = await sendSmtpEmail(user.email, `SSoma — ${input.title}`, input.body);
        if (sent) {
          channels.push('email');
          emailStatus = 'SENT';
          emailSentAt = new Date();
        }
      }
    }
  } catch (err) {
    emailStatus = 'RETRY_QUEUED';
    emailLastError = err instanceof Error ? err.message : 'SMTP notification failed';
    logger.warn({ err: emailLastError, type: input.type }, 'SMTP email notification skipped');
  }

  if (!isDbConnected()) return null;

  try {
    return await Notification.create({
      userClerkId: input.userClerkId,
      orderCode: input.orderCode,
      type: input.type,
      title: input.title,
      body: input.body,
      isRead: false,
      channels,
      emailTo,
      emailSubject: emailTo ? `SSoma — ${input.title}` : undefined,
      emailStatus,
      emailAttempts: emailStatus === 'NOT_APPLICABLE' ? 0 : 1,
      emailLastError,
      emailSentAt,
    });
  } catch (err) {
    logger.error({ err, type: input.type }, 'Failed to save Notification record');
    return null;
  }
}

async function sendTelegramPush(botToken: string, chatId: string, text: string): Promise<boolean> {
  if (!botToken || !chatId || env.NODE_ENV === 'test') return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        disable_web_page_preview: true,
      }),
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function sendSmtpEmail(to: string, subject: string, text: string, html?: string): Promise<boolean> {
  if (smtpSenderOverride && env.NODE_ENV === 'test') {
    await smtpSenderOverride({ to, subject, text, html });
    return true;
  }
  if (!readiness.smtp() || env.NODE_ENV === 'test') return false;
  const transporter = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    ...(env.SMTP_USER
      ? {
          auth: {
            user: env.SMTP_USER,
            pass: env.SMTP_PASS,
          },
        }
      : {}),
  });
  await transporter.sendMail({
    from: env.SMTP_FROM,
    to,
    subject,
    text: `${text}\n\n— SSoma Digital Commerce (${env.FRONTEND_URL})`,
    ...(html ? { html } : {}),
  });
  return true;
}

export async function listUserNotifications(
  clerkUserId: string,
  page = 1,
  limit = 20,
): Promise<Paged<NotificationDoc> & { unreadCount: number }> {
  const { page: p, limit: l, skip } = pageParams(page, limit, 50);
  const filter = { userClerkId: clerkUserId };
  const [items, total, unreadCount] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(l),
    Notification.countDocuments(filter),
    Notification.countDocuments({ userClerkId: clerkUserId, isRead: false }),
  ]);
  return {
    items,
    total,
    page: p,
    limit: l,
    hasMore: skip + items.length < total,
    unreadCount,
  };
}

export async function markNotificationRead(
  clerkUserId: string,
  notificationId: string,
): Promise<boolean> {
  if (!Types.ObjectId.isValid(notificationId)) {
    throw AppError.badRequest('Invalid notification identifier', 'INVALID_ID');
  }
  const updated = await Notification.findOneAndUpdate(
    { _id: notificationId, userClerkId: clerkUserId },
    { $set: { isRead: true } },
    { returnDocument: 'after' },
  );
  return Boolean(updated);
}

export async function markAllNotificationsRead(clerkUserId: string): Promise<number> {
  const res = await Notification.updateMany(
    { userClerkId: clerkUserId, isRead: false },
    { $set: { isRead: true } },
  );
  return res.modifiedCount;
}
