import { createHmac } from "node:crypto";
import { isIP } from "node:net";

const PROD = "https://catalogo.ventasdonatello.com";
const PROD_DB = "lotgmhfqzthhhadavwlu.supabase.co";
const MAX_BYTES = 1024;
const EVENTS = new Set(["catalog_session", "product_view", "product_open", "whatsapp_click",
  "favorite_add", "favorite_remove", "favorites_share", "catalog_search", "category_filter", "product_share"]);
const SEARCH = new Set(["sillas","sillones","sofas","mesas","lamparas","espejos","buros","comedores",
  "escritorios","camas","decoracion","otros"]);
const PLACEMENTS = new Set(["","catalog_card","catalog_modal","product_card","product_modal",
  "favorites","directo","google","facebook","instagram","whatsapp","interno","otros"]);
const FIELDS = new Set(["event_name","product_code","category","search_term","placement"]);
const PRODUCT_EVENTS = new Set(["product_view","product_open","favorite_add","favorite_remove","product_share"]);

export function validateEvent(input) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some(key => !FIELDS.has(key))) return null;
  const { event_name, product_code = "", category = "", search_term = "", placement = "" } = input;
  if ([event_name, product_code, category, search_term, placement].some(v => typeof v !== "string")) return null;
  if (!EVENTS.has(event_name) || !PLACEMENTS.has(placement) || search_term !== "" ||
      category.length > 100 || (product_code && !/^[A-Za-z0-9_-]{1,64}$/.test(product_code)) ||
      (PRODUCT_EVENTS.has(event_name) && !product_code)) return null;
  if (event_name === "catalog_search" && (!SEARCH.has(category) || product_code)) return null;
  if (!PRODUCT_EVENTS.has(event_name) && event_name !== "whatsapp_click" && product_code) return null;
  return { event_name, product_code, category: event_name === "catalog_search" || event_name === "category_filter" ? category : "", placement };
}

// Secrets are server-only and the API is opt-in. Preview may only use an isolated
// Supabase project; a preview of the catalogue can never record into production.
function config(env) {
  if (env.DONATELLO_ANALYTICS_ENABLED !== "true" || env.VERCEL !== "1") return null;
  const production = env.VERCEL_ENV === "production";
  if (!production && env.VERCEL_ENV !== "preview") return null;
  const url = new URL(env.DONATELLO_ANALYTICS_URL);
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
      !/^[a-z0-9]+\.supabase\.co$/.test(url.hostname) ||
      (production ? url.hostname !== PROD_DB : url.hostname === PROD_DB)) return null;
  const key = env.DONATELLO_ANALYTICS_SERVICE_KEY;
  const salt = env.DONATELLO_ANALYTICS_HMAC_SECRET;
  if (!key || !salt || salt.length < 32 || (!production && !env.VERCEL_URL)) return null;
  return { url, key, salt, origin: production ? PROD : "https://" + env.VERCEL_URL,
    environment: production ? "production" : "preview" };
}

export function makeHandler({ env = process.env, request = (...args) => fetch(...args) } = {}) {
  return async function handler(req, res) {
    res.setHeader("Cache-Control", "no-store");
    const done = status => res.status(status).end();
    if (req.method !== "POST") { res.setHeader("Allow", "POST"); return done(405); }
    let cfg;
    try { cfg = config(env); } catch { return done(503); }
    if (!cfg) return done(503);
    if (req.headers?.origin !== cfg.origin) return done(403);
    // Vercel overwrites x-forwarded-for. Do not trust arbitrary client IP headers
    // or comma-separated chains. Do not use with a custom trusted proxy.
    const ip = req.headers["x-forwarded-for"];
    if (typeof ip !== "string" || !isIP(ip)) return done(403);
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] || "")) return done(415);
    if (Number(req.headers["content-length"]) > MAX_BYTES) return done(413);
    let input;
    try {
      const raw = typeof req.body === "string" ? req.body : JSON.stringify(req.body);
      if (!raw || Buffer.byteLength(raw, "utf8") > MAX_BYTES) return done(413);
      input = JSON.parse(raw);
    } catch { return done(400); }
    const event = validateEvent(input);
    if (!event) return done(400);
    // Daily pseudonym; no raw IP in the request to Supabase or in stored events.
    const today = new Date().toISOString().slice(0, 10);
    const hash = createHmac("sha256", cfg.salt).update(today + "|" + ip).digest("hex");
    try {
      const response = await request(new URL("/rest/v1/rpc/donatello_catalog_record_event", cfg.url),
        { method: "POST", headers: { apikey: cfg.key,
          ...(cfg.key.startsWith("sb_secret_") ? {} : { Authorization: "Bearer " + cfg.key }),
          "Content-Type": "application/json" }, signal: AbortSignal.timeout(3000),
          body: JSON.stringify({ p_visitor_hash: hash, p_environment: cfg.environment,
            p_event_name: event.event_name, p_product_code: event.product_code,
            p_category: event.category, p_placement: event.placement }) });
      if (!response.ok) return done(503);
      return done(await response.json() === true ? 204 : 429);
    } catch { return done(503); }
  };
}
export default makeHandler();
