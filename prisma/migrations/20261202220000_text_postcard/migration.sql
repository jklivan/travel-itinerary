-- Texting Postcard: a linked phone number per person, and the short code that links it.
ALTER TABLE "User" ADD COLUMN "phone" VARCHAR(20),
ADD COLUMN "phoneVerifiedAt" TIMESTAMP(3),
ADD COLUMN "phoneLinkCode" VARCHAR(8),
ADD COLUMN "phoneLinkCodeExpires" TIMESTAMP(3);

CREATE UNIQUE INDEX "User_phone_key" ON "User"("phone");
CREATE UNIQUE INDEX "User_phoneLinkCode_key" ON "User"("phoneLinkCode");
