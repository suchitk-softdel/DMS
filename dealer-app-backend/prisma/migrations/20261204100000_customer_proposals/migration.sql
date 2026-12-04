-- Customer proposals: the dealer offers its customer products and prices, records
-- the customer's answer and marks the job installed. Installing takes the units
-- off stock and registers the warranty, so registrations (and claims) can now
-- come from a proposal instead of a manufacturer order.
-- AlterTable
ALTER TABLE "Customer" ADD COLUMN "phone" TEXT;

-- AlterTable
ALTER TABLE "DealerSale" ADD COLUMN "proposalId" TEXT;

-- CreateTable
CREATE TABLE "Proposal" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "dealerId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "createdById" TEXT,
    "requirement" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "total" REAL NOT NULL,
    "sentAt" DATETIME,
    "validUntil" DATETIME,
    "decidedAt" DATETIME,
    "changeRequest" TEXT,
    "rejectionReason" TEXT,
    "cancelReason" TEXT,
    "installedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Proposal_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "Dealer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Proposal_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Proposal_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ProposalItem" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "proposalId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPrice" REAL NOT NULL,
    CONSTRAINT "ProposalItem_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "Proposal" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ProposalItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_WarrantyRegistration" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "dealerId" TEXT NOT NULL,
    "orderId" TEXT,
    "orderItemId" INTEGER,
    "proposalId" TEXT,
    "proposalItemId" INTEGER,
    "productId" TEXT NOT NULL,
    "customerId" TEXT,
    "serialNumber" TEXT NOT NULL,
    "installDate" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL,
    CONSTRAINT "WarrantyRegistration_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "Dealer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WarrantyRegistration_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "WarrantyRegistration_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "WarrantyRegistration_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "Proposal" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "WarrantyRegistration_proposalItemId_fkey" FOREIGN KEY ("proposalItemId") REFERENCES "ProposalItem" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "WarrantyRegistration_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WarrantyRegistration_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_WarrantyRegistration" ("createdAt", "customerId", "dealerId", "id", "installDate", "orderId", "orderItemId", "productId", "serialNumber") SELECT "createdAt", "customerId", "dealerId", "id", "installDate", "orderId", "orderItemId", "productId", "serialNumber" FROM "WarrantyRegistration";
DROP TABLE "WarrantyRegistration";
ALTER TABLE "new_WarrantyRegistration" RENAME TO "WarrantyRegistration";
CREATE UNIQUE INDEX "WarrantyRegistration_serialNumber_key" ON "WarrantyRegistration"("serialNumber");
CREATE INDEX "WarrantyRegistration_dealerId_idx" ON "WarrantyRegistration"("dealerId");
CREATE INDEX "WarrantyRegistration_orderId_idx" ON "WarrantyRegistration"("orderId");
CREATE INDEX "WarrantyRegistration_proposalId_idx" ON "WarrantyRegistration"("proposalId");
CREATE TABLE "new_Claim" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "dealerId" TEXT NOT NULL,
    "registrationId" TEXT NOT NULL,
    "orderId" TEXT,
    "productId" TEXT NOT NULL,
    "customerId" TEXT,
    "serialNumber" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "description" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "filedAt" DATETIME NOT NULL,
    "stageChangedAt" DATETIME NOT NULL,
    "resolvedAt" DATETIME,
    "rejectionReason" TEXT,
    CONSTRAINT "Claim_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "Dealer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Claim_registrationId_fkey" FOREIGN KEY ("registrationId") REFERENCES "WarrantyRegistration" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Claim_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Claim_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Claim_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Claim" ("amount", "customerId", "dealerId", "description", "filedAt", "id", "orderId", "productId", "registrationId", "rejectionReason", "resolvedAt", "serialNumber", "stage", "stageChangedAt") SELECT "amount", "customerId", "dealerId", "description", "filedAt", "id", "orderId", "productId", "registrationId", "rejectionReason", "resolvedAt", "serialNumber", "stage", "stageChangedAt" FROM "Claim";
DROP TABLE "Claim";
ALTER TABLE "new_Claim" RENAME TO "Claim";
CREATE INDEX "Claim_dealerId_stage_idx" ON "Claim"("dealerId", "stage");
CREATE INDEX "Claim_orderId_idx" ON "Claim"("orderId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "Proposal_dealerId_status_idx" ON "Proposal"("dealerId", "status");

-- CreateIndex
CREATE INDEX "ProposalItem_proposalId_idx" ON "ProposalItem"("proposalId");

