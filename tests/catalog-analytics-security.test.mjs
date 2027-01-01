import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler, validateEvent } from "../api/catalog-event.js";
const env={VERCEL:"1",VERCEL_ENV:"production",DONATELLO_ANALYTICS_ENABLED:"true",
  DONATELLO_ANALYTICS_URL:"https://lotgmhfqzthhhadavwlu.supabase.co",
  DONATELLO_ANALYTICS_SERVICE_KEY:"synthetic-key",DONATELLO_ANALYTICS_HMAC_SECRET:"a".repeat(40)};
const body={event_name:"product_view",product_code:"DON-000001",category:"",search_term:"",placement:"catalog_modal"};
const headers={origin:"https://catalogo.ventasdonatello.com","x-forwarded-for":"192.0.2.1","content-type":"application/json"};
async function run({request,env:customEnv,body:customBody=body,headers:customHeaders=headers,method="POST"}={}) {
  const calls=[]; let status;
  const handler=makeHandler({env:customEnv??env,request:async (url,opts)=>{
    calls.push({url:String(url),opts});
    return request ? request(url,opts) : {ok:true,json:async()=>true};
  }});
  const res={setHeader(){}, status(value){status=value;return this;},end(){}};
  await handler({method,headers:customHeaders,body:customBody},res);
  return {calls,status};
}
test("evento válido se registra por una función de servidor y no envía IP o nombre falso",async()=>{
  const {calls,status}=await run();
  assert.equal(status,204); assert.equal(calls.length,1);
  assert.match(calls[0].url,/\/rpc\/donatello_catalog_record_event$/);
  const payload=JSON.parse(calls[0].opts.body);
  assert.equal(payload.p_environment,"production");
  assert.match(payload.p_visitor_hash,/^[a-f0-9]{64}$/);
  assert.ok(!calls[0].opts.body.includes("192.0.2.1"));
  assert.ok(!("p_product_name" in payload));
});
test("no acepta campos adicionales, texto libre de búsqueda ni evento desconocido",()=>{
  for(const item of [{...body,environment:"production"},{...body,product_name:"falso"},
    {...body,search_term:"correo@example.com"},{...body,event_name:"inventado"},{...body,product_code:"invalid code"},
    {...body,placement:"sin permiso"},{...body,product_code:""},{...body,category:"x".repeat(101)}])
    assert.equal(validateEvent(item),null);
  assert.ok(validateEvent({event_name:"catalog_search",category:"sillas"}));
  assert.equal(validateEvent({event_name:"catalog_search",category:"texto libre"}),null);
});
test("el método GET, origen externo, IP ausente o falsificada y JSON inválido no llegan a la BD", async()=>{
  for(const [opts,expected] of [
    [{method:"GET"},405],[{headers:{...headers,origin:"https://otro.invalid"}},403],
    [{headers:{...headers,"x-forwarded-for":"192.0.2.1, 203.0.113.1"}},403],
    [{headers:{...headers,"x-forwarded-for":undefined}},403],
    [{headers:{...headers,"content-type":"text/plain"}},415],
    [{body:"x".repeat(1025)},413],[{body:"{"},400],[{body:{...body,product_name:"x"}},400]
  ]) {const r=await run(opts);assert.equal(r.status,expected);assert.equal(r.calls.length,0);}
});
test("por defecto no se ejecuta; preview no puede usar producción",async()=>{
  for(const custom of [{...env,DONATELLO_ANALYTICS_ENABLED:"false"},
    {...env,VERCEL_ENV:"preview",VERCEL_URL:"preview.vercel.app"},{...env,VERCEL:"0"},
    {...env,DONATELLO_ANALYTICS_HMAC_SECRET:"short"}]){
    const r=await run({env:custom}); assert.equal(r.status,503);assert.equal(r.calls.length,0);
  }
});
test("preview con BD diferente exige origen exacto y siempre etiqueta preview",async()=>{
  const r=await run({env:{...env,VERCEL_ENV:"preview",VERCEL_URL:"preview.vercel.app",
    DONATELLO_ANALYTICS_URL:"https://testisolated.supabase.co"},
    headers:{...headers,origin:"https://preview.vercel.app"}});
  assert.equal(r.status,204);assert.equal(JSON.parse(r.calls[0].opts.body).p_environment,"preview");
});
test("SQL niega cuota e indisponibilidad no bloquea navegación",async()=>{
  assert.equal((await run({request:async()=>({ok:true,json:async()=>false})})).status,429);
  assert.equal((await run({request:async()=>{throw Error("offline");}})).status,503);
  const src=readFileSync(new URL("../src/commercialTelemetry.js",import.meta.url),"utf8");
  assert.match(src,/fetch\("\/track\/catalog-event"/); assert.doesNotMatch(src,/\.from\(/);
  assert.match(src,/\.catch\(\(\) => \{\}\)/);
});
test("SQL restringe RPC a service_role y separación de preparar/cerrar inserción",()=>{
  const prepare=readFileSync(new URL("../supabase/staged/catalog_analytics_prepare.sql",import.meta.url),"utf8");
  const cutover=readFileSync(new URL("../supabase/staged/catalog_analytics_cutover.sql",import.meta.url),"utf8");
  assert.match(prepare,/FOR UPDATE/); assert.match(prepare,/minute_hits >= 240/);
  assert.match(prepare,/minute_hits >= 40/); assert.match(prepare,/GRANT EXECUTE[^;]+TO service_role/);
  assert.doesNotMatch(prepare,/DROP POLICY/); assert.match(cutover,/REVOKE INSERT \(id,created_at,/);
  assert.match(cutover,/DROP POLICY IF EXISTS "Public may record minimal catalog interactions"/);
});

test("clave opaca de servicio sólo via apikey; no como JWT de usuario",async()=>{
  const r=await run({env:{...env,DONATELLO_ANALYTICS_SERVICE_KEY:"sb_secret_synthetic"}});
  assert.equal(r.status,204); assert.equal(r.calls[0].opts.headers.apikey,"sb_secret_synthetic");
  assert.equal(r.calls[0].opts.headers.Authorization,undefined);
});
