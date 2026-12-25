-- CreateTable
CREATE TABLE "TeacherSlotLock" (
    "id" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "data" JSONB NOT NULL,

    CONSTRAINT "TeacherSlotLock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TeacherSlotLockLog" (
    "id" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "data" JSONB NOT NULL,

    CONSTRAINT "TeacherSlotLockLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TeacherSlotLock_position_idx" ON "TeacherSlotLock"("position");

-- CreateIndex
CREATE INDEX "TeacherSlotLockLog_position_idx" ON "TeacherSlotLockLog"("position");
