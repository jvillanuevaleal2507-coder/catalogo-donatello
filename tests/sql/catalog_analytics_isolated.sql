\set ON_ERROR_STOP on
-- Synthetic PostgreSQL only: never run this test in a live database.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE TABLE public.products(code text PRIMARY KEY,name text,category text);
INSERT INTO public.products VALUES('DON-TEST','Mesa ficticia','Mesas');
CREATE TABLE public.catalog_analytics_events(
 id uuid DEFAULT gen_random_uuid() PRIMARY KEY, created_at timestamptz DEFAULT now() NOT NULL,
 environment text NOT NULL, event_name text NOT NULL, product_code text NOT NULL DEFAULT '',
 product_name text NOT NULL DEFAULT '', category text NOT NULL DEFAULT '', search_term text NOT NULL DEFAULT '',
 placement text NOT NULL DEFAULT ''
);
ALTER TABLE public.catalog_analytics_events ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.catalog_analytics_events TO authenticated;
GRANT INSERT(environment,event_name,product_code,product_name,category,search_term,placement)
 ON public.catalog_analytics_events TO anon,authenticated;
CREATE POLICY "Public may record minimal catalog interactions" ON public.catalog_analytics_events
 FOR INSERT TO anon,authenticated WITH CHECK (true);
\ir ../../supabase/staged/catalog_analytics_prepare.sql
DO $$
BEGIN
 IF has_function_privilege('anon','public.donatello_catalog_record_event(text,text,text,text,text,text)','EXECUTE')
 OR has_function_privilege('authenticated','public.donatello_catalog_record_event(text,text,text,text,text,text)','EXECUTE')
 OR NOT has_function_privilege('service_role','public.donatello_catalog_record_event(text,text,text,text,text,text)','EXECUTE')
 THEN RAISE EXCEPTION 'Incorrect RPC privileges'; END IF;
 IF NOT has_column_privilege('anon','public.catalog_analytics_events','event_name','INSERT')
 THEN RAISE EXCEPTION 'Prepare closed existing client prematurely'; END IF;
END; $$;
SET ROLE service_role;
DO $$
BEGIN
 IF NOT public.donatello_catalog_record_event(repeat('a',64),'preview','product_view','DON-TEST','fake user input','catalog_modal')
 THEN RAISE EXCEPTION 'Valid event denied'; END IF;
 IF public.donatello_catalog_record_event(repeat('a',64),'preview','catalog_search','','private free text','')
 OR public.donatello_catalog_record_event(repeat('a',64),'preview','product_view','NONEXISTENT','','catalog_modal')
 THEN RAISE EXCEPTION 'Invalid event accepted'; END IF;
END; $$;
RESET ROLE;
DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.catalog_analytics_events WHERE product_name='Mesa ficticia' AND category='Mesas'
 AND search_term='' AND environment='preview') OR (SELECT count(*) FROM public.catalog_analytics_events)<>1
 THEN RAISE EXCEPTION 'Canonical labels not enforced'; END IF;
END; $$;
UPDATE donatello_internal.catalog_event_visitors SET day_hits=300 WHERE visitor_hash=repeat('a',64);
SET ROLE service_role;
DO $$
BEGIN
 IF public.donatello_catalog_record_event(repeat('a',64),'preview','catalog_session','','','directo')
 THEN RAISE EXCEPTION 'Visitor limit bypassed'; END IF;
END; $$;
RESET ROLE;
UPDATE donatello_internal.catalog_event_global SET day_hits=10000 WHERE environment='preview';
SET ROLE service_role;
DO $$
BEGIN
 IF public.donatello_catalog_record_event(repeat('b',64),'preview','catalog_session','','','directo')
 THEN RAISE EXCEPTION 'Global limit bypassed'; END IF;
END; $$;
RESET ROLE;
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM donatello_internal.catalog_event_visitors WHERE visitor_hash=repeat('b',64))
 THEN RAISE EXCEPTION 'Global cap allowed unbounded visitor row allocation'; END IF;
END; $$;
\ir ../../supabase/staged/catalog_analytics_cutover.sql
DO $$
BEGIN
 IF has_column_privilege('anon','public.catalog_analytics_events','event_name','INSERT')
 OR has_column_privilege('authenticated','public.catalog_analytics_events','event_name','INSERT')
 OR NOT has_table_privilege('authenticated','public.catalog_analytics_events','SELECT')
 THEN RAISE EXCEPTION 'Incorrect cutover privileges'; END IF;
END; $$;
\ir ../../supabase/staged/catalog_analytics_rollback.sql
DO $$
BEGIN
 IF NOT has_column_privilege('anon','public.catalog_analytics_events','event_name','INSERT')
 THEN RAISE EXCEPTION 'Rollback failed'; END IF;
END; $$;
SELECT 'Catalog analytics isolated SQL tests passed' AS result;
