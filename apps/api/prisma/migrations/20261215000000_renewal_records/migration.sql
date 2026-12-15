-- CreateTable
CREATE TABLE "RenewalRecord" (
    "id" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "data" JSONB NOT NULL,

    CONSTRAINT "RenewalRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RenewalRecord_position_idx" ON "RenewalRecord"("position");
