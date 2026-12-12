import { loadFeishuConfiguration } from "./feishu-config";
import { FeishuApiError, FeishuClient } from "./feishu-client";
import { database } from "../store";

const MAX_ATTEMPTS = 5;
const BACKOFF_MS = [5_000, 30_000, 120_000, 600_000];

function nextRetryDate(attemptsAfterFailure: number, now: number): Date {
  const idx = Math.max(0, Math.min(BACKOFF_MS.length - 1, attemptsAfterFailure - 1));
  return new Date(now + BACKOFF_MS[idx]);
}

let inFlightDrain: Promise<void> | null = null;
let rerunNeeded = false;

export async function processFeishuOutbox(options?: {
  limit?: number;
  client?: FeishuClient;
  now?: number;
}): Promise<{ processed: number; sent: number; failed: number }> {
  let client = options?.client;
  if (!client) {
    const config = await loadFeishuConfiguration().catch(() => null);
    if (!config || !config.enabled) {
      return { processed: 0, sent: 0, failed: 0 };
    }
    client = new FeishuClient(config);
  }

  const now = options?.now ?? Date.now();
  const limit = options?.limit ?? 20;
  const candidates = await database.feishuDelivery.findMany({
    where: {
      status: "pending",
      OR: [{ retryAt: null }, { retryAt: { lte: new Date(now) } }],
    },
    orderBy: { createdAt: "asc" },
    take: limit,
  });

  let processed = 0;
  let sent = 0;
  let failed = 0;

  for (const row of candidates) {
    const claimed = await database.feishuDelivery.updateMany({
      where: { id: row.id, status: "pending" },
      data: { status: "processing" },
    });
    if (claimed.count === 0) continue;

    processed++;
    const nextAttempts = row.attempts + 1;
    try {
      const targetType = row.targetType === "chat_id" ? "chat_id" : "open_id";
      const { messageId } = await client.sendInteractiveCard(
        targetType,
        row.targetId,
        row.payload as Record<string, unknown>,
        row.id,
      );
      await database.feishuDelivery.update({
        where: { id: row.id },
        data: {
          status: "sent",
          attempts: nextAttempts,
          feishuMessageId: messageId || null,
          error: null,
          retryAt: null,
          sentAt: new Date(),
        },
      });
      sent++;
    } catch (error) {
      const retryable = error instanceof FeishuApiError ? error.retryable : true;
      const errMsg = error instanceof Error ? error.message.slice(0, 500) : "发送失败";
      if (retryable && nextAttempts < MAX_ATTEMPTS) {
        await database.feishuDelivery.update({
          where: { id: row.id },
          data: {
            status: "pending",
            attempts: nextAttempts,
            retryAt: nextRetryDate(nextAttempts, now),
            error: errMsg,
          },
        });
      } else {
        await database.feishuDelivery.update({
          where: { id: row.id },
          data: {
            status: "failed",
            attempts: nextAttempts,
            retryAt: null,
            error: errMsg,
          },
        });
        failed++;
      }
    }
  }

  return { processed, sent, failed };
}

export function kickFeishuDispatcher(): void {
  if (inFlightDrain) {
    rerunNeeded = true;
    return;
  }

  const run = async () => {
    try {
      do {
        rerunNeeded = false;
        const result = await processFeishuOutbox();
        if (result.processed > 0 && result.sent > 0) {
          // Check immediately in case more queued rows accumulated during the batch
          const more = await database.feishuDelivery.count({
            where: {
              status: "pending",
              OR: [{ retryAt: null }, { retryAt: { lte: new Date() } }],
            },
          });
          if (more > 0) rerunNeeded = true;
        }
      } while (rerunNeeded);
    } catch {
      process.stderr.write("Feishu notification dispatch failed; rows remain queued.\n");
    } finally {
      inFlightDrain = null;
      if (rerunNeeded) {
        rerunNeeded = false;
        kickFeishuDispatcher();
      }
    }
  };

  inFlightDrain = run();
}
