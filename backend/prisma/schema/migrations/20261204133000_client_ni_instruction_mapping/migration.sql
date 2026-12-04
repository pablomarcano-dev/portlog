-- Add independent NI defaults without rewriting existing client or billing records.
ALTER TABLE "clients"
  ADD COLUMN "operationalSpecialRequirements" TEXT,
  ADD COLUMN "operationalPortCostsBilling" TEXT,
  ADD COLUMN "operationalCommercialOperatorBilling" TEXT,
  ADD COLUMN "operationalTechnicalManagementBilling" TEXT,
  ADD COLUMN "administrativePortCostsBilling" TEXT,
  ADD COLUMN "administrativeOwnerExpensesBilling" TEXT,
  ADD COLUMN "administrativeTechnicalManagementBilling" TEXT;
