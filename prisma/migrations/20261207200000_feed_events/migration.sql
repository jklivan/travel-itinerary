-- Feed activity for the For You feed: trips seen, opened and shared, and destinations searched.
CREATE TABLE "FeedEvent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "itineraryId" TEXT,
    "kind" VARCHAR(10) NOT NULL,
    "term" VARCHAR(120),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FeedEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "FeedEvent_userId_kind_createdAt_idx" ON "FeedEvent"("userId", "kind", "createdAt");
CREATE INDEX "FeedEvent_userId_itineraryId_idx" ON "FeedEvent"("userId", "itineraryId");

ALTER TABLE "FeedEvent" ADD CONSTRAINT "FeedEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FeedEvent" ADD CONSTRAINT "FeedEvent_itineraryId_fkey" FOREIGN KEY ("itineraryId") REFERENCES "Itinerary"("id") ON DELETE CASCADE ON UPDATE CASCADE;
