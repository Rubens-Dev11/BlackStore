-- Pixels publicitaires (Meta, TikTok, Google) de BlackStore et des boutiques.
ALTER TABLE "marketplace_settings" ADD COLUMN "meta_pixel_id" VARCHAR(20),
ADD COLUMN "tiktok_pixel_id" VARCHAR(30),
ADD COLUMN "google_analytics_id" VARCHAR(20),
ADD COLUMN "google_tag_manager_id" VARCHAR(20);

ALTER TABLE "stores" ADD COLUMN "meta_pixel_id" VARCHAR(20),
ADD COLUMN "tiktok_pixel_id" VARCHAR(30),
ADD COLUMN "google_analytics_id" VARCHAR(20);
