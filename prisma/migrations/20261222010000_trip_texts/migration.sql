-- Trip texts (lib/tripTexts): a switch per person, and a record of each one sent so none goes twice.
ALTER TABLE "User" ADD COLUMN "tripTexts" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "TripText" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tripId" TEXT NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "day" VARCHAR(10) NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TripText_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TripText_userId_tripId_kind_day_key" ON "TripText"("userId", "tripId", "kind", "day");

ALTER TABLE "TripText" ADD CONSTRAINT "TripText_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
