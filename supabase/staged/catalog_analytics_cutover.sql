-- STAGED ONLY. Apply ONLY after the new catalog endpoint is proven and traffic has switched.
-- Explicitly revoke both table and column privileges; table-level REVOKE alone
-- does not remove column-level grants. Keep existing admin SELECT policy intact.
BEGIN;
REVOKE INSERT ON public.catalog_analytics_events FROM PUBLIC,anon,authenticated;
REVOKE INSERT (id,created_at,environment,event_name,product_code,product_name,category,search_term,placement)
ON public.catalog_analytics_events FROM PUBLIC,anon,authenticated;
DROP POLICY IF EXISTS "Public may record minimal catalog interactions" ON public.catalog_analytics_events;
COMMIT;
