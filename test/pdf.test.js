import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { pdfLookup, pdfText } from '../public/pdf-text.js';
import { createHandlers } from '../src/server.js';
import { desktopAction } from '../src/desktop.js';
import { openAcademicCorpus } from '../src/academic-corpus.js';

test('PDF selections normalize layout and ligatures without flattening formulae or legitimate hyphens', () => {
  for (const [raw, expected] of [
    ['adsorp-\r\ntion','adsorption'],['adsorp\u00ad\ntion','adsorption'],['mass\n  transfer','mass transfer'],
    ['CO₂ ﬂux at 25 °C','CO₂ flux at 25 °C'],['water-\nbased membrane','water-based membrane'],
    ['选 择\n性','选择性'],['水通量，\n渗透率','水通量，渗透率'], ['m²·s⁻¹','m²·s⁻¹']
  ]) assert.equal(pdfText(raw),expected);
  assert.equal(pdfLookup('mass\ntransfer').local,'传质');
  assert.equal(pdfLookup('CO₂').mode,undefined);
  assert.ok(pdfLookup('a'.repeat(4001)).error);
  assert.ok(pdfLookup('  \n ').error);
});

test('native PDF readers and the web reader use the same scientific bilingual terminology', async () => {
  const offline={ respond:assert.fail,fastRespond:assert.fail };
  for (const [text,answer] of [['吸 附','adsorption'],['adsorp-\ntion','吸附'],['选择性','selectivity'],['permeance','渗透系数']]) {
    assert.equal(pdfLookup(text).local,answer);
    const {result,route}=await desktopAction({action:'translate',scene:'pdf',text},offline);
    assert.equal(result,answer);
    assert.equal(route,'local');
  }
  const result = await desktopAction({ action:'translate',scene:'pdf',text:'We measured\nthe ﬂux at 25 °C.' },{
    fastRespond:async p=>{
      assert.equal(p.input,'We measured the flux at 25 °C.');
      assert.match(p.instructions,/学术论文/);
      return '我们在 25 °C 下测定通量。';
    }
  });
  assert.equal(result.result,'我们在 25 °C 下测定通量。');
});

test('reader uses local assets from an explicit list and has no file upload handler',async t=>{
  const config={http:true,openai:{},copyleaks:{}};
  const corpus=openAcademicCorpus();
  const server=createServer(createHandlers(config,{},corpus).main).listen(0,'127.0.0.1');
  await once(server,'listening');
  config.port=server.address().port;
  t.after(async()=>{await new Promise(done=>server.close(done));corpus.close();});
  const base='http://127.0.0.1:'+config.port;
  const page=await fetch(base+'/pdf?file=https://example.org/doc.pdf');
  const policy=page.headers.get('content-security-policy');
  assert.match(policy,/worker-src 'self'/);
  assert.doesNotMatch(policy,/https?:/);
  const html=await page.text();
  assert.match(html,/type="file"/);
  assert.doesNotMatch(html,/example\.org|type="submit"[^>]+formaction=/);
  for(const resource of ['pdf.js','pdf-text.js','pdf-ocr.js','pdf.css','pdf-lib/pdf.mjs','pdf-lib/pdf.worker.mjs','pdf-lib/ocr.js',
    'pdf-lib/ocr.worker.js','pdf-lib/ocr-core.wasm.js','pdf-lib/eng.traineddata.gz','pdf-lib/chi_sim.traineddata.gz']) {
    const asset=await fetch(base+'/'+resource);
    assert.equal(asset.status,200,resource);
    if (/\.m?js$/.test(resource)) assert.match(asset.headers.get('content-type'),/javascript/);
    assert.ok((await asset.arrayBuffer()).byteLength>100);
  }
  for (const name of ['.env','package.json','pdf-lib/.env','pdf-lib/package.json','pdf-lib/unknown.js']) {
    assert.equal((await fetch(base+'/'+name)).status,404);
  }
  assert.equal((await fetch(base+'/pdf',{method:'POST',body:'blocked'})).status,404);
  const source=readFileSync(new URL('../public/pdf.js',import.meta.url),'utf8');
  assert.doesNotMatch(source,/URLSearchParams|XMLHttpRequest/);
});
