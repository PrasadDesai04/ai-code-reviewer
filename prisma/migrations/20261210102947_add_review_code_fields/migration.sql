-- AlterTable
ALTER TABLE "review_sessions" ADD COLUMN     "code" TEXT,
ADD COLUMN     "language" TEXT,
ALTER COLUMN "branch" DROP NOT NULL,
ALTER COLUMN "repositoryId" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "review_sessions_userId_createdAt_idx" ON "review_sessions"("userId", "createdAt");
