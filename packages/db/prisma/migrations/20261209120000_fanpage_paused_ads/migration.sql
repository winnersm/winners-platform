-- Anuncios pausados por página (PAUSED, CAMPAIGN_PAUSED, ADSET_PAUSED). Junto a
-- activeAds dice si la página ya tiene campañas, aunque no estén gastando: el
-- clonador v2 solo reparte páginas sin ninguna.
ALTER TABLE "meta"."Fanpage" ADD COLUMN IF NOT EXISTS "pausedAds" INTEGER;
