import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { localModels, selectModels } from '../macos/models.mjs';
import { startMac } from '../macos/main.mjs';
import { installManifest } from '../macos/word.mjs';

const directory=t=>{
  const home=mkdtempSync(join(tmpdir(),'Isogrammer Mac '));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  return home;
};
test('Mac uses only supported local models and pulls a model only on demand',async()=>{
  assert.equal(selectModels(['qwen3:1.7b']).ollamaModel,'qwen3:1.7b');
  assert.equal(selectModels(['qwen3:1.7b','qwen2.5:7b']).ollamaModel,'qwen2.5:7b');
  let installed=false,requests=0;
  const client=localModels(()=>{},async(url,options)=>{
    assert.ok(url.startsWith('http://127.0.0.1:11434/api/'));
    if (url.endsWith('/tags')) return Response.json({models:[
      {name:'qwen2.5:7b',remote_host:'cloud'},...(installed?[{name:'qwen3:1.7b'}]:[])
    ]});
    requests++;
    assert.equal(JSON.parse(options.body).model,'qwen3:1.7b');
    installed=true;
    return new Response('{"completed":20,"total":25}\n{"status":"success"}\n');
  });
  assert.equal((await client.refresh()).main,undefined);
  assert.equal(client.start('untrusted'),false);
  assert.equal(requests,0);
  assert.equal(client.start('quick'),true);
  assert.equal(client.start('full'),false);
  for (let i=0;i<50&&!client.state().task.done;i++) await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(client.state().main,'qwen3:1.7b');
  assert.equal(requests,1);
});

test('Mac upgrades from 7B to local 8B even if a pre-download status poll is still in flight',async()=>{
  const old=[{name:'qwen2.5:7b'},{name:'qwen3:1.7b'},{name:'qwen3:8b',remote_model:'cloud'}];
  const current=[...old,{name:'qwen3:8b'}];
  let calls=0,finishPoll;
  const changes=[];
  const models=localModels(m=>changes.push(m.ollamaModel),async (url,init)=>{
    if(url.endsWith('/pull')) {
      assert.equal(JSON.parse(init.body).model,'qwen3:8b');
      return new Response('{"status":"success"}\n');
    }
    if(++calls===2) return new Promise(resolve=>{finishPoll=()=>resolve(Response.json({models:old}));});
    return Response.json({models:calls===1?old:current});
  });
  const before=await models.refresh();
  assert.equal(before.main,'qwen2.5:7b');
  assert.equal(before.targets.full,'qwen3:8b');
  const pending=models.refresh();
  assert.equal(models.start('full'),true);
  await new Promise(resolve=>setImmediate(resolve));
  finishPoll();
  await pending;
  for(let i=0;i<50&&!models.state().task.done;i++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(models.state().task.done,true);
  assert.equal(models.state().main,'qwen3:8b');
  assert.equal(models.state().quick,'qwen3:1.7b');
  assert.deepEqual(changes,['qwen2.5:7b','qwen3:8b']);
  assert.equal(models.start('full'),false);
});

test('Mac academic writing and verification use 8B with both legacy and translation models installed',async t=>{
  const home=directory(t);
  const tags=['qwen3:1.7b','qwen2.5:7b','qwen3:8b'].map(name=>({name}));
  const app=await startMac({port:0,home,request:async()=>Response.json({models:tags})});
  const sent=[];
  const http=globalThis.fetch;
  const text='We conducted a measurement of the sample viscosity.';
  const edited='We measured the sample viscosity.';
  t.mock.method(globalThis,'fetch', async(url,init)=>{
    assert.equal(url,'http://127.0.0.1:11434/api/chat');
    const body=JSON.parse(init.body);
    sent.push(body.model);
    const content=body.format?JSON.stringify(body.format.properties.options?{options:[edited]}:{equivalent:[true]}):edited;
    return Response.json({message:{content}});
  });
  const post=async (path,data)=>{
    const response=await http(app.origin+'/api/'+path,{method:'POST',headers:{origin:app.origin,
      'X-Isogrammer':'1','Content-Type':'application/json'},body:JSON.stringify(data)});
    const result=await response.json();
    assert.equal(response.status,200,result.error);
    return result;
  };
  try {
    const academic={action:'polish',scene:'academic',text};
    assert.equal((await post('desktop',academic)).result,edited);
    const live=await post('desktop',{...academic,live:true});
    assert.equal(live.result,edited);
    assert.equal(live.route,'local');
    assert.equal((await post('desktop',{...academic,live:true,text:'We measured the viscosity of the sample.'})).result,edited);
    assert.deepEqual((await post('passage-edit',{text,quick:true,mode:'academic'})).options,[edited]);
    assert.deepEqual(sent,Array(5).fill('qwen3:8b'));
  } finally { app.close(); }
});
test('Mac keeps an explicit selection out of the URL and consumes it once; offline translation and PDF still work',async t=>{
  const home=directory(t);
  const conflict=createServer().listen(0,'127.0.0.1');
  await once(conflict,'listening');
  t.after(()=>conflict.close());
  const opened=[];
  const app=await startMac({port:conflict.address().port,home,open:p=>opened.push(p),request:async()=>{throw Error();}});
  try {
    const {origin}=app;
    assert.notEqual(new URL(origin).port,String(conflict.address().port));
    const headers={'X-Isogrammer':'1','Content-Type':'application/json',origin};
    assert.equal((await fetch(origin+'/api/mac/status')).status,403);
    const status=await (await fetch(origin+'/api/mac/status',{headers})).json();
    assert.equal(status.online,false);
    app.command('desk'); app.command('pdf');
    app.command('selection '+Buffer.from('adsorption').toString('base64'));
    assert.equal(opened[0],origin+'/');
    assert.equal(opened[1],origin+'/pdf');
    assert.match(opened[2],/\/#[a-f0-9]{48}$/);
    const token=new URL(opened[2]).hash.slice(1);
    const request={method:'POST',headers:{...headers,'X-Selection-Id':token},body:'{}'};
    const url=origin+'/api/mac/selection';
    assert.equal((await fetch(url,{...request,headers:{...request.headers,origin:'https://example.org'}})).status,403);
    assert.equal((await (await fetch(url,request)).json()).text,'adsorption');
    assert.equal((await fetch(url,request)).status,404);
    const paper=origin+'/api/mac/manuscript';
    const send=text=>fetch(paper,{method:'POST',headers,body:JSON.stringify({text})});
    assert.equal((await send('x'.repeat(4001))).status,400);
    const text='The samples was prepared with 5 mmol of NaCl.';
    const ticket=await (await send(text)).json();
    assert.deepEqual(Object.keys(ticket),['id']);
    assert.match(ticket.id,/^[a-f0-9]{48}$/);
    const consumePaper={...request,headers:{...headers,'X-Selection-Id':ticket.id}};
    assert.deepEqual(await (await fetch(url,consumePaper)).json(),{text,action:'document'});
    assert.equal((await fetch(url,consumePaper)).status,404);
    app.command('panel');
    assert.equal(opened.at(-1),origin+'/manuscript.html');
    app.command('word');
    assert.equal(opened.at(-1),origin+'/#word');
    app.command('academic');
    assert.equal(opened.at(-1),origin+'/#academic');
    for (const action of ['document','polish','rewrite']) {
      const text=action==='document'?'A long paper. '.repeat(600):'The samples was ready.';
      app.command(action+' '+Buffer.from(text).toString('base64'));
      const target=new URL(opened.at(-1));
      assert.equal(target.pathname,action==='document'?'/manuscript.html':'/');
      assert.match(target.hash,/^#[a-f0-9]{48}$/);
      const consume={...request,headers:{...headers,'X-Selection-Id':target.hash.slice(1)}};
      assert.deepEqual(await (await fetch(url,consume)).json(),{text,action});
      assert.equal((await fetch(url,consume)).status,404);
    }
    for (const path of ['/','/desk.css','/desk.js','/pdf','/pdf-lib/pdf.mjs','/index.html','/manuscript.html','/manuscript.js','/manuscript.css','/manuscript-engine.js','/referee.js']) {
      const res=await fetch(origin+path);
      assert.equal(res.status,200,path);
      await res.arrayBuffer();
    }
    for (const [action,text,output] of [['translate','adsorption','吸附'],['translate','选择性','selectivity'],['check','We was ready.','We were ready.']]) {
      const res=await fetch(origin+'/api/desktop',{method:'POST',headers,body:JSON.stringify({text,action})});
      assert.equal((await res.json()).result,output);
    }
    assert.equal(existsSync(join(home,'Library','Containers')),false);
    assert.equal(existsSync(join(home,'Library','Application Support','Isogrammer','localhost.key')),false);
    assert.equal((await fetch(origin+'/api/mac/word',{method:'POST',headers:{...headers,origin:'https://example.com'}})).status,403);
  } finally { app.close(); }
});
test('Mac Word catalog setup can run twice using the same manifest',async t=>{
  const home=directory(t);
  await installManifest(home);
  await installManifest(home);
  const xml=join(home,'Library','Containers','com.microsoft.Word','Data','Documents','wef','Isogrammer.xml');
  assert.deepEqual(readFileSync(xml),readFileSync(new URL('../manifest.xml',import.meta.url)));
});
