import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const blueprints = source.slice(source.indexOf('const AMBIENT_BLUEPRINTS'),source.indexOf('function buildAmbientWhatsAppLink'));
const selector = source.slice(source.indexOf('  const ambientScenes = useMemo'),source.indexOf('  const selectedImages ='));
function evaluate(products, date=Date.UTC(2026,11,28), coverPreference=null) {
  return vm.runInNewContext(blueprints+'\n'+selector+'\nJSON.stringify({ambientScenes,covers,currentCover})',{products,useMemo:fn=>fn(),coverPreference,Date:class extends Date{static now(){return date}}});
}
const blueprintList = vm.runInNewContext(blueprints+'\nJSON.stringify(AMBIENT_BLUEPRINTS)');
const catalog = JSON.parse(blueprintList).flatMap(scene=>scene.productCodes).filter((code,index,all)=>all.indexOf(code)===index).map(code=>({id:code,code,stock:1,name:code==='DON-000130'?'Set de 2 sillas':code,price:100}));
const resolve = (...args)=>JSON.parse(evaluate(...args));
test('siete combinaciones, seis imágenes editoriales y tres portadas',()=>{
  const result=resolve(catalog);
  assert.equal(result.ambientScenes.length,7);
  assert.equal(result.ambientScenes.filter(s=>s.visualScene).length,6);
  assert.equal(result.covers.length,3);
  for(const scene of result.ambientScenes.filter(s=>s.visualScene)) assert.ok(fs.existsSync(new URL('../public'+scene.sceneImage,import.meta.url)));
});
test('la portada avanza cada semana y permite elegir otra',()=>{
  assert.notEqual(resolve(catalog).currentCover.key,resolve(catalog, Date.UTC(2027,0,4)).currentCover.key);
  assert.equal(resolve(catalog,Date.UTC(2026,11,28),'oficina-roble-natural').currentCover.key,'oficina-roble-natural');
});
test('el inventario agotado y los productos ausentes ocultan escenas completas',()=>{
  const depleted=resolve(catalog.map(p=>p.code==='DON-000176'?{...p,stock:0}:p));
  assert.equal(depleted.ambientScenes.length,5);
  assert.equal(depleted.covers.length,1);
  const missingPair=resolve(catalog.filter(p=>p.code!=='DON-000130'));
  assert.equal(missingPair.ambientScenes.length,6);
  assert.equal(resolve([]).ambientScenes.length,0);
});
test('la cantidad visual de dos sillas corresponde a un set disponible',()=>{
  assert.ok(resolve(catalog).ambientScenes.some(s=>s.key==='comedor-farmhouse-natural'));
  assert.ok(!resolve(catalog.map(p=>p.code==='DON-000130'?{...p,name:'Silla individual'}:p)).ambientScenes.some(s=>s.key==='comedor-farmhouse-natural'));
});

test('las tres ambientaciones nuevas se ocultan al faltar una pieza, sin cambiar las portadas',()=>{
  for(const [code,key] of [['DON-000078','terraza-ratan-premium'],['DON-000013','recamara-individual-serena'],['DON-000168','bano-roble-dorado']]){
    const result=resolve(catalog.map(p=>p.code===code?{...p,stock:0}:p));
    assert.ok(!result.ambientScenes.some(s=>s.key===key));
    assert.equal(result.covers.length,3);
  }
});
