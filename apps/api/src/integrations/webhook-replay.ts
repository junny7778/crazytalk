import { database, lockBusiness, runBusinessTransaction } from "../store";
import { applyClassInEvent } from "./webhook-events";

export const UNMATCHED_WEBHOOK_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export async function processMappedClassInEvents(nowMs = Date.now()) {
  const pendingCount = await database.classInWebhook.count({
    where: { processedAt: null, error: { in: ["待关联外部课节", "待关联外部班级"] } },
  });
  if (!pendingCount) return;
  await runBusinessTransaction(async tx => {
    await lockBusiness(tx);
    const pending = await tx.classInWebhook.findMany({ where: { processedAt: null, error: {in:["待关联外部课节","待关联外部班级"]} }, orderBy: { receivedAt: "asc" } });
    for (const row of pending) {
      let error: string | null;
      try { error = await applyClassInEvent(tx, row.payload, row.id); }
      catch { error = "事件字段与订阅契约不一致"; }
      const timedOutUnmatched =
        (error === "待关联外部课节" || error === "待关联外部班级") &&
        nowMs - row.receivedAt.getTime() >= UNMATCHED_WEBHOOK_MAX_AGE_MS;
      await tx.classInWebhook.update({
        where: { id: row.id },
        data: timedOutUnmatched
          ? {
              error: `${error}（超过 24 小时未匹配，已停止重试）`,
              processedAt: new Date(nowMs),
            }
          : {
              error,
              processedAt: error ? null : new Date(nowMs),
            },
      });
    }
  }, { timeout: 30000 });
}
