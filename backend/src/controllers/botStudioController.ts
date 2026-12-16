import type { Request, Response, NextFunction } from 'express';
import { AppError } from '../utils/errors.js';
import {
  cancelBroadcastJob,
  createBroadcastJob,
  evaluateCustomerBotAccess,
  getAdminBotStudioState,
  getBroadcastAudienceCounts,
  getRuntimeBotConfigSnapshot,
  listBroadcastJobs,
  recordSubscriberInteraction,
  sendTestBroadcastMessage,
  startUpdateCycle,
  stopUpdateCycle,
  testCustomerBotConnection,
  updateAdminBotConfig,
  verifyBotAdminOnDestinations,
} from '../services/botStudioService.js';
import {
  buildAvailableProductsCatalogMessages,
  listRecentTelegramAnnouncements,
  publishAvailableProductsCatalog,
  publishCustomChannelAnnouncement,
  sendTestPurchaseNotification,
  testMandatoryGroupConnection,
  testUpdatesChannelConnection,
} from '../services/telegramEcosystemService.js';

function requireAdminActor(req: Request) {
  if (!req.actor) throw AppError.unauthorized();
  return req.actor;
}

export async function getAdminBotStudioHandler(_req: Request, res: Response, next: NextFunction) {
  try {
    const state = await getAdminBotStudioState();
    res.json({ success: true, data: state });
  } catch (err) {
    next(err);
  }
}

export async function updateAdminBotConfigHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireAdminActor(req);
    const updated = await updateAdminBotConfig(actor.clerkUserId, actor.role, req.body);
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

export async function testAdminBotConnectionHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireAdminActor(req);
    const result = await testCustomerBotConnection(actor.clerkUserId, actor.role);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function verifyAdminBotDestinationsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireAdminActor(req);
    const result = await verifyBotAdminOnDestinations(actor.clerkUserId, actor.role);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function testAdminBotGroupHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireAdminActor(req);
    const result = await testMandatoryGroupConnection(actor.clerkUserId, actor.role);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function testAdminUpdatesChannelHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireAdminActor(req);
    const result = await testUpdatesChannelConnection(actor.clerkUserId, actor.role);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function previewAdminChannelCatalogHandler(
  _req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const preview = await buildAvailableProductsCatalogMessages();
    res.json({ success: true, data: preview });
  } catch (err) {
    next(err);
  }
}

export async function publishAdminChannelCatalogHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireAdminActor(req);
    const result = await publishAvailableProductsCatalog({
      actorClerkId: actor.clerkUserId,
      actorRole: actor.role,
      trigger: 'MANUAL',
    });
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function publishAdminChannelAnnouncementHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireAdminActor(req);
    const result = await publishCustomChannelAnnouncement(actor.clerkUserId, actor.role, req.body);
    res.status(201).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function testAdminPurchaseNotificationHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireAdminActor(req);
    const result = await sendTestPurchaseNotification(
      actor.clerkUserId,
      actor.role,
      req.body?.template,
    );
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function listAdminTelegramAnnouncementsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const limit = req.query.limit ? Number(req.query.limit) : 25;
    const logs = await listRecentTelegramAnnouncements(limit);
    res.json({ success: true, data: logs });
  } catch (err) {
    next(err);
  }
}

export async function startAdminUpdateCycleHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireAdminActor(req);
    const cycle = await startUpdateCycle(actor.clerkUserId, actor.role, req.body?.promptMessage);
    res.status(201).json({ success: true, data: cycle });
  } catch (err) {
    next(err);
  }
}

export async function stopAdminUpdateCycleHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireAdminActor(req);
    const cycle = await stopUpdateCycle(actor.clerkUserId, actor.role, req.body?.outcome);
    res.json({ success: true, data: cycle });
  } catch (err) {
    next(err);
  }
}

export async function getAdminBroadcastAudienceHandler(
  _req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const counts = await getBroadcastAudienceCounts();
    res.json({ success: true, data: counts });
  } catch (err) {
    next(err);
  }
}

export async function listAdminBroadcastsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const page = req.query.page ? Number(req.query.page) : 1;
    const limit = req.query.limit ? Number(req.query.limit) : 15;
    const jobs = await listBroadcastJobs(page, limit);
    res.json({ success: true, data: jobs });
  } catch (err) {
    next(err);
  }
}

export async function sendAdminBroadcastTestHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const actor = requireAdminActor(req);
    const result = await sendTestBroadcastMessage(actor.clerkUserId, actor.role, req.body);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function createAdminBroadcastHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireAdminActor(req);
    const job = await createBroadcastJob(actor.clerkUserId, actor.role, req.body);
    res.status(202).json({ success: true, data: job });
  } catch (err) {
    next(err);
  }
}

export async function cancelAdminBroadcastHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = requireAdminActor(req);
    const job = await cancelBroadcastJob(
      actor.clerkUserId,
      actor.role,
      String(req.params.jobCode),
    );
    res.json({ success: true, data: job });
  } catch (err) {
    next(err);
  }
}

// --- Bot Runtime Handlers (HMAC authenticated via /api/v1/bot/*) ----------

export async function botGetRuntimeConfigHandler(_req: Request, res: Response, next: NextFunction) {
  try {
    const config = await getRuntimeBotConfigSnapshot();
    res.json({ success: true, data: config });
  } catch (err) {
    next(err);
  }
}

export async function botEvaluateAccessHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await evaluateCustomerBotAccess({
      tgUserId: req.body.tgUserId,
      chatId: req.body.chatId,
      username: req.body.username,
      firstName: req.body.firstName,
      lastName: req.body.lastName,
      command: req.body.command,
      isStart: req.body.isStart,
    });
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function botSetSubscriberLanguageHandler(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const sub = await recordSubscriberInteraction({
      tgUserId: req.body.tgUserId,
      language: req.body.language,
      command: 'language',
    });
    res.json({
      success: true,
      data: {
        tgUserId: req.body.tgUserId,
        language: sub?.language ?? req.body.language,
      },
    });
  } catch (err) {
    next(err);
  }
}
