-- CreateTable
CREATE TABLE "ClassInNetworkReport" (
    "id" TEXT NOT NULL,
    "lessonId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "uid" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "actionTime" INTEGER NOT NULL,
    "reportTime" INTEGER NOT NULL,
    "mediaDuration" INTEGER NOT NULL DEFAULT 0,
    "localIP" TEXT NOT NULL DEFAULT '',
    "socket" TEXT NOT NULL DEFAULT 'UDP',
    "mediaPort" INTEGER NOT NULL DEFAULT 0,
    "good" INTEGER NOT NULL DEFAULT 0,
    "normal" INTEGER NOT NULL DEFAULT 0,
    "bad" INTEGER NOT NULL DEFAULT 0,
    "poor" INTEGER NOT NULL DEFAULT 0,
    "notReach" INTEGER NOT NULL DEFAULT 0,
    "total" INTEGER NOT NULL DEFAULT 0,
    "avgDelay" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "avgVariance" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "loss" INTEGER NOT NULL DEFAULT 0,
    "udpTotalPkts" INTEGER NOT NULL DEFAULT 0,
    "isPoor" BOOLEAN NOT NULL DEFAULT false,
    "isOffline" BOOLEAN NOT NULL DEFAULT false,
    "isIssue" BOOLEAN NOT NULL DEFAULT false,
    "gatewayGood" INTEGER NOT NULL DEFAULT 0,
    "gatewayNormal" INTEGER NOT NULL DEFAULT 0,
    "gatewayBad" INTEGER NOT NULL DEFAULT 0,
    "gatewayPoor" INTEGER NOT NULL DEFAULT 0,
    "gatewayNotReach" INTEGER NOT NULL DEFAULT 0,
    "gatewayTotal" INTEGER NOT NULL DEFAULT 0,
    "gatewayAvgDelay" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "gatewayAvgVariance" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "gatewayLoss" INTEGER NOT NULL DEFAULT 0,
    "gatewayAddress" TEXT NOT NULL DEFAULT '',
    "gateway2Good" INTEGER NOT NULL DEFAULT 0,
    "gateway2Normal" INTEGER NOT NULL DEFAULT 0,
    "gateway2Bad" INTEGER NOT NULL DEFAULT 0,
    "gateway2Poor" INTEGER NOT NULL DEFAULT 0,
    "gateway2NotReach" INTEGER NOT NULL DEFAULT 0,
    "gateway2Total" INTEGER NOT NULL DEFAULT 0,
    "gateway2AvgDelay" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "gateway2AvgVariance" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "gateway2Loss" INTEGER NOT NULL DEFAULT 0,
    "gateway2Address" TEXT NOT NULL DEFAULT '',
    "cpuLow" INTEGER NOT NULL DEFAULT 0,
    "cpuMedium" INTEGER NOT NULL DEFAULT 0,
    "cpuHigh" INTEGER NOT NULL DEFAULT 0,
    "cpuBusy" INTEGER NOT NULL DEFAULT 0,
    "cpuTotal" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClassInNetworkReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClassInClassroomExit" (
    "id" TEXT NOT NULL,
    "lessonId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "uid" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "clientId" INTEGER NOT NULL DEFAULT 0,
    "actionTime" INTEGER NOT NULL,
    "reason" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClassInClassroomExit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClassInNetworkReport_lessonId_role_reportTime_idx" ON "ClassInNetworkReport"("lessonId", "role", "reportTime");

-- CreateIndex
CREATE INDEX "ClassInNetworkReport_courseId_classId_idx" ON "ClassInNetworkReport"("courseId", "classId");

-- CreateIndex
CREATE INDEX "ClassInClassroomExit_lessonId_role_actionTime_idx" ON "ClassInClassroomExit"("lessonId", "role", "actionTime");

-- CreateIndex
CREATE INDEX "ClassInClassroomExit_courseId_classId_idx" ON "ClassInClassroomExit"("courseId", "classId");
