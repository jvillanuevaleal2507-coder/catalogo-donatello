-- STAGED ONLY. Run first in isolated Supabase. Does NOT revoke the legacy client.
BEGIN;
CREATE SCHEMA IF NOT EXISTS donatello_internal;
REVOKE ALL ON SCHEMA donatello_internal FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS donatello_internal.catalog_event_global (
  environment text PRIMARY KEY CHECK (environment IN ('preview','production')),
  minute_start timestamptz NOT NULL, minute_hits int NOT NULL,
  day_start date NOT NULL, day_hits int NOT NULL
);
CREATE TABLE IF NOT EXISTS donatello_internal.catalog_event_visitors (
  environment text NOT NULL CHECK (environment IN ('preview','production')),
  visitor_hash text NOT NULL CHECK (visitor_hash ~ '^[0-9a-f]{64}$'),
  minute_start timestamptz NOT NULL, minute_hits int NOT NULL,
  day_start date NOT NULL, day_hits int NOT NULL,
  PRIMARY KEY(environment,visitor_hash)
);
ALTER TABLE donatello_internal.catalog_event_global ENABLE ROW LEVEL SECURITY;
ALTER TABLE donatello_internal.catalog_event_visitors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON donatello_internal.catalog_event_global,donatello_internal.catalog_event_visitors FROM PUBLIC,anon,authenticated;

-- Only the server calls this function with a daily pseudonym. Serialize the
-- global bucket before touching visitor rows so concurrent requests cannot
-- exceed caps or create unlimited limiter rows. Counters saturate at limits.
CREATE OR REPLACE FUNCTION public.donatello_catalog_record_event(
  p_visitor_hash text, p_environment text, p_event_name text,
  p_product_code text, p_category text, p_placement text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_minute timestamptz := pg_catalog.date_trunc('minute', pg_catalog.clock_timestamp());
  v_day date := (pg_catalog.clock_timestamp() AT TIME ZONE 'UTC')::date;
  v_name text := ''; v_category text := ''; v_code text := '';
  v_global donatello_internal.catalog_event_global%ROWTYPE;
  v_visitor donatello_internal.catalog_event_visitors%ROWTYPE;
BEGIN
  IF p_visitor_hash IS NULL OR p_visitor_hash !~ '^[0-9a-f]{64}$'
     OR p_environment IS NULL OR p_environment NOT IN ('production','preview')
     OR p_event_name IS NULL OR p_event_name NOT IN ('catalog_session','product_view','product_open','whatsapp_click',
       'favorite_add','favorite_remove','favorites_share','catalog_search','category_filter','product_share')
     OR p_product_code IS NULL OR (p_product_code <> '' AND p_product_code !~ '^[A-Za-z0-9_-]{1,64}$')
     OR p_category IS NULL OR pg_catalog.char_length(p_category) > 100
     OR p_placement IS NULL OR p_placement NOT IN ('','catalog_card','catalog_modal','product_card',
       'product_modal','favorites','directo','google','facebook','instagram','whatsapp','interno','otros')
  THEN RETURN false; END IF;
  IF p_event_name IN ('product_view','product_open','favorite_add','favorite_remove','product_share')
     AND p_product_code = '' THEN RETURN false; END IF;
  IF p_product_code <> '' AND p_event_name NOT IN ('product_view','product_open','favorite_add','favorite_remove','product_share','whatsapp_click')
  THEN RETURN false; END IF;
  IF p_event_name = 'catalog_search' AND p_category NOT IN ('sillas','sillones','sofas','mesas',
      'lamparas','espejos','buros','comedores','escritorios','camas','decoracion','otros') THEN RETURN false; END IF;

  INSERT INTO donatello_internal.catalog_event_global AS g VALUES(p_environment,v_minute,0,v_day,0)
  ON CONFLICT (environment) DO NOTHING;
  SELECT * INTO v_global FROM donatello_internal.catalog_event_global g
    WHERE g.environment=p_environment FOR UPDATE;
  -- Use current time after waiting for the global lock.
  v_minute := pg_catalog.date_trunc('minute', pg_catalog.clock_timestamp());
  v_day := (pg_catalog.clock_timestamp() AT TIME ZONE 'UTC')::date;
  IF v_global.day_start <> v_day THEN
    DELETE FROM donatello_internal.catalog_event_visitors WHERE environment=p_environment AND day_start < v_day;
    v_global.day_start:=v_day; v_global.day_hits:=0;
  END IF;
  IF v_global.minute_start <> v_minute THEN v_global.minute_start:=v_minute; v_global.minute_hits:=0; END IF;
  IF v_global.minute_hits >= 240 OR v_global.day_hits >= 10000 THEN RETURN false; END IF;
  UPDATE donatello_internal.catalog_event_global SET minute_start=v_minute,minute_hits=v_global.minute_hits+1,
    day_start=v_day,day_hits=v_global.day_hits+1 WHERE environment=p_environment;

  INSERT INTO donatello_internal.catalog_event_visitors VALUES(p_environment,p_visitor_hash,v_minute,0,v_day,0)
  ON CONFLICT (environment,visitor_hash) DO NOTHING;
  SELECT * INTO v_visitor FROM donatello_internal.catalog_event_visitors
    WHERE environment=p_environment AND visitor_hash=p_visitor_hash FOR UPDATE;
  IF v_visitor.day_start <> v_day THEN v_visitor.day_hits:=0; END IF;
  IF v_visitor.minute_start <> v_minute THEN v_visitor.minute_hits:=0; END IF;
  IF v_visitor.minute_hits >= 40 OR v_visitor.day_hits >= 300 THEN RETURN false; END IF;
  UPDATE donatello_internal.catalog_event_visitors SET minute_start=v_minute,minute_hits=v_visitor.minute_hits+1,
    day_start=v_day,day_hits=v_visitor.day_hits+1 WHERE environment=p_environment AND visitor_hash=p_visitor_hash;

  IF p_product_code <> '' THEN
    -- No browser-submitted product names or personal data; canonical public fields only.
    SELECT p.code,pg_catalog.left(coalesce(p.name,''),140),pg_catalog.left(coalesce(p.category,''),100)
      INTO v_code,v_name,v_category FROM public.products p WHERE p.code=p_product_code LIMIT 1;
    IF NOT FOUND THEN RETURN false; END IF;
  ELSIF p_event_name='catalog_search' THEN v_category:=p_category;
  ELSIF p_event_name='category_filter' THEN
    IF p_category='Todas' THEN v_category:='Todas';
    ELSE
      SELECT pg_catalog.left(coalesce(nullif(pg_catalog.btrim(p.category),''),'General'),100)
        INTO v_category FROM public.products p
        WHERE pg_catalog.lower(coalesce(nullif(pg_catalog.btrim(p.category),''),'General'))=pg_catalog.lower(p_category) LIMIT 1;
      IF NOT FOUND THEN RETURN false; END IF;
    END IF;
  END IF;
  INSERT INTO public.catalog_analytics_events(environment,event_name,product_code,product_name,category,search_term,placement)
  VALUES(p_environment,p_event_name,v_code,v_name,v_category,'',p_placement);
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.donatello_catalog_record_event(text,text,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.donatello_catalog_record_event(text,text,text,text,text,text) TO service_role;
COMMIT;
