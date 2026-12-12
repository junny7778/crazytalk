-- CreateTable
CREATE TABLE "FeishuBinding" (
    "accountId" TEXT NOT NULL,
    "openId" TEXT NOT NULL,
    "unionId" TEXT,
    "feishuName" TEXT NOT NULL,
    "avatarUrl" TEXT,
    "boundAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeishuBinding_pkey" PRIMARY KEY ("accountId")
);

-- CreateTable
CREATE TABLE "FeishuOAuthState" (
    "state" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "returnPath" TEXT NOT NULL DEFAULT '/',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FeishuOAuthState_pkey" PRIMARY KEY ("state")
);

-- CreateTable
CREATE TABLE "FeishuDelivery" (
    "id" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "recipientName" TEXT NOT NULL DEFAULT '',
    "accountId" TEXT,
    "title" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "retryAt" TIMESTAMP(3),
    "feishuMessageId" TEXT,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeishuDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FeishuBinding_openId_key" ON "FeishuBinding"("openId");

-- CreateIndex
CREATE INDEX "FeishuBinding_openId_idx" ON "FeishuBinding"("openId");

-- CreateIndex
CREATE INDEX "FeishuOAuthState_expiresAt_idx" ON "FeishuOAuthState"("expiresAt");

-- CreateIndex
CREATE INDEX "FeishuOAuthState_accountId_idx" ON "FeishuOAuthState"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "FeishuDelivery_dedupeKey_key" ON "FeishuDelivery"("dedupeKey");

-- CreateIndex
CREATE INDEX "FeishuDelivery_status_retryAt_createdAt_idx" ON "FeishuDelivery"("status", "retryAt", "createdAt");

-- CreateIndex
CREATE INDEX "FeishuDelivery_eventType_createdAt_idx" ON "FeishuDelivery"("eventType", "createdAt");

-- CreateIndex
CREATE INDEX "FeishuDelivery_sourceKey_idx" ON "FeishuDelivery"("sourceKey");

-- AddForeignKey
ALTER TABLE "FeishuBinding" ADD CONSTRAINT "FeishuBinding_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;
