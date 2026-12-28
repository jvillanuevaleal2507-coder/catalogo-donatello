import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const app=fs.readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8');
const map=JSON.parse(fs.readFileSync(new URL('../src/catalogThumbnails.json',import.meta.url),'utf8'));
const functions=app.slice(app.indexOf('function thumbnailUrl('),app.indexOf('function ProgressiveProductImage('))+app.slice(app.indexOf('function getProductImages('),app.indexOf('const AMBIENT_BLUEPRINTS'));
const evalFn=(expr,context={})=>vm.runInNewContext(functions+'\n'+expr,{catalogThumbnails:map,...context});
test('all static thumbnails are valid content-addressed WebP assets',()=>{
 assert.ok(Object.keys(map).length>=49);
 for(const path of Object.values(map)){
  assert.match(path,/^\/thumbs\/don-\d+-[a-f0-9]{16}\.webp$/);
  const data=fs.readFileSync(new URL('../public'+path,import.meta.url));
  assert.equal(data.subarray(0,4).toString(),'RIFF');
  assert.equal(data.subarray(8,12).toString(),'WEBP');
  assert.ok(data.length<260000);
 }
});
test('a source maps only to its own cached preview; new products retain live source',()=>{
 const [src,path]=Object.entries(map)[0];
 assert.equal(evalFn('thumbnailUrl(src)',{src}),path);
 assert.equal(evalFn('thumbnailUrl(src)',{src:'https://example.com/new.jpg'}),'https://example.com/new.jpg');
 assert.match(evalFn('thumbnailUrl(src)',{src:'https://test.supabase.co/storage/v1/object/public/photos/new.png'}),/render\/image\/public.*width=480/);
});
test('a cached secondary photograph remains tied to the same product',()=>{
 const src=Object.keys(map)[0];
 assert.equal(evalFn('getPreviewImage(product)',{product:{image_url:'https://example.com/unavailable.jpg',image_url_2:src}}),src);
 assert.equal(evalFn('getPreviewIndex(product)',{product:{image_url:'https://example.com/unavailable.jpg',image_url_2:src}}),1);
 assert.equal(evalFn('getPreviewIndex(product)',{product:{image_url:src,image_url_2:'https://example.com/other.jpg'}}),0);
});
test('browser caches content-addressed thumbnails and gives hero loading priority',()=>{
 const config=JSON.parse(fs.readFileSync(new URL('../vercel.json',import.meta.url),'utf8'));
 const thumb=config.headers.find(h=>h.source==='/thumbs/(.*)');
 assert.match(thumb.headers[0].value,/max-age=31536000, immutable/);
 assert.match(app,/src=\{currentCover\?\.sceneImage \|\| DEFAULT_COVER\}[\s\S]{0,140}fetchPriority="high"/);
});
