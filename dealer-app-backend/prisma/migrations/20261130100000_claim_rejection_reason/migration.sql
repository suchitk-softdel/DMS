-- Warranty Management: the manufacturer's reason when it rejects a claim
-- (shown to the dealer).
ALTER TABLE "Claim" ADD COLUMN "rejectionReason" TEXT;
