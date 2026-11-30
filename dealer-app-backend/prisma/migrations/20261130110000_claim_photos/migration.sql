-- Proof for a warranty claim: photos the dealer uploads (JPG or PNG, up to
-- 5 MB each, 1 to 5 per claim). The image files are kept on disk
-- (uploads/claims/<id>.<ext>); this table records who owns them and which
-- claim they belong to. claimId is empty until the claim is submitted.
CREATE TABLE "ClaimPhoto" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "dealerId" TEXT NOT NULL,
    "claimId" TEXT,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "uploadedById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ClaimPhoto_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "Dealer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ClaimPhoto_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "Claim" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "ClaimPhoto_claimId_idx" ON "ClaimPhoto"("claimId");
