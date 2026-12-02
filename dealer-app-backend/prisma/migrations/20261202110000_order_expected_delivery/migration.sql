-- Order Approvals: the delivery date the manufacturer promises when it sends
-- a quote. Shown to the dealer with the quote.
ALTER TABLE "Order" ADD COLUMN "expectedDelivery" DATETIME;
