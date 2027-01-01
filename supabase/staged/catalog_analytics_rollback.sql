-- Emergency legacy rollback only if specifically authorized. Re-opens the audited exposure.
BEGIN;
GRANT INSERT (environment,event_name,product_code,product_name,category,search_term,placement)
ON public.catalog_analytics_events TO anon,authenticated;
CREATE POLICY "Public may record minimal catalog interactions" ON public.catalog_analytics_events
FOR INSERT TO anon,authenticated WITH CHECK (true);
COMMIT;
