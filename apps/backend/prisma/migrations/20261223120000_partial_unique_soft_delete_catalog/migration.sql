-- Replace global unique constraints on soft-deletable catalog & service-area tables
-- with partial unique indexes scoped to non-deleted rows (deleted_at IS NULL).

-- DropIndex
DROP INDEX IF EXISTS "service_areas_pincode_key";

-- DropIndex
DROP INDEX IF EXISTS "categories_name_key";

-- DropIndex
DROP INDEX IF EXISTS "categories_slug_key";

-- DropIndex
DROP INDEX IF EXISTS "sub_services_slug_key";

-- CreateIndex
CREATE INDEX IF NOT EXISTS "service_areas_pincode_idx" ON "service_areas"("pincode");
CREATE INDEX IF NOT EXISTS "categories_name_idx" ON "categories"("name");
CREATE INDEX IF NOT EXISTS "categories_slug_idx" ON "categories"("slug");
CREATE INDEX IF NOT EXISTS "sub_services_slug_idx" ON "sub_services"("slug");

-- Partial Unique Indexes for active (non-deleted) rows
CREATE UNIQUE INDEX "service_areas_pincode_active_key" ON "service_areas"("pincode") WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX "categories_name_active_key" ON "categories"("name") WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX "categories_slug_active_key" ON "categories"("slug") WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX "sub_services_slug_active_key" ON "sub_services"("slug") WHERE "deleted_at" IS NULL;

