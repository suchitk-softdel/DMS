-- Order Approvals: the manufacturer's note to the dealer when it sends a quote
-- (for example low stock or a changed price). Shown to the dealer.
ALTER TABLE "Order" ADD COLUMN "quoteNote" TEXT;
