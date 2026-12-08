-- Text Postcard: each person's texting conversation is one ongoing PlanChat, marked channel = 'text'.
ALTER TABLE "PlanChat" ADD COLUMN "channel" VARCHAR(10);

CREATE INDEX "PlanChat_userId_channel_idx" ON "PlanChat"("userId", "channel");
