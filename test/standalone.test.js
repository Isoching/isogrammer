import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,existsSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startWindows} from '../desktop/service.mjs';
import {localModels} from '../macos/models.mjs';
import {respondWithOllama} from '../src/ai.js';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

test('packaged desktop script parses and every static control is present',()=>{
  const path=fileURLToPath(new URL('../macos/desk.js',import.meta.url));
  execFileSync(process.execPath,['--check',path]);
  const html=readFileSync(new URL('../macos/desk.html',import.meta.url),'utf8');
  const script=readFileSync(path,'utf8');
  for(const [,id] of script.matchAll(/\$\('([\w-]+)'\)/g)) assert.ok(html.includes('id="'+id+'"'),id);
});

test('Windows portable starts without Word or Ollama and never downloads automatically',async t=>{
  const root=mkdtempSync(join(tmpdir(),'Iso Desktop '));
  const paths=[];
  const app=await startWindows({root,request:async url=>{paths.push(new URL(url).pathname);throw Error('offline')}});
  t.after(()=>{app.close();rmSync(root,{recursive:true,force:true})});
  const headers={'X-Isogrammer':'1','Content-Type':'application/json',origin:app.origin};
  const status=await (await fetch(app.origin+'/api/mac/status',{headers})).json();
  assert.equal(status.platform,'windows');
  assert.equal(status.online,false);
  assert.equal(status.version,JSON.parse(readFileSync(new URL('../package.json',import.meta.url))).version);
  assert.equal(existsSync(join(root,'localhost.key')),false);
  const post=(name,origin=app.origin)=>fetch(app.origin+'/api/mac/'+name,{method:'POST',headers:{...headers,origin},body:'{}'});
  assert.equal((await post('full','https://example.org')).status,403);
  assert.equal((await post('cancel','https://example.org')).status,403);
  assert.equal((await post('full')).status,409);
  assert.equal((await post('connect')).status,404);
  assert.ok(paths.every(s=>s==='/api/tags'));
  const result=await fetch(app.origin+'/api/desktop',{method:'POST',headers,body:JSON.stringify({action:'translate',text:'adsorption'})});
  const answer=await result.json();
  assert.equal(result.status,200,answer.error);
  assert.equal(answer.result,'吸附');
});

test('pull can be cancelled, retried, and cannot be duplicated',async()=>{
  let loaded=false, count=0;
  const local=localModels(()=>{},async(url,{signal,body})=>{
    if(url.endsWith('/tags'))return Response.json({models:[{name:'qwen2.5:7b'},...(loaded?[{name:'qwen3:8b'}]:[])]});
    assert.equal(JSON.parse(body).model,'qwen3:8b');
    count++;
    if(count===1)return new Promise((ok,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
    loaded=true;
    return new Response('{"status":"success"}\n');
  });
  assert.equal((await local.refresh()).main,'qwen2.5:7b');
  assert.equal(local.start('full'),true);
  assert.equal(local.start('quick'),false);
  local.cancel();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(local.state().task.cancelled,true);
  assert.equal(local.start('full'),true);
  for(let i=0;i<50&&!local.state().task.done;i++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(local.state().main,'qwen3:8b');
  assert.equal(local.start('full'),false);
  assert.equal(count,2);
});

test('both model sizes request three minutes of idle retention',async t=>{
  const calls=[];
  t.mock.method(globalThis,'fetch',async(_url,options)=>{
    calls.push(JSON.parse(options.body));
    return Response.json({message:{content:'OK'}});
  });
  for(const fast of [true,false])await respondWithOllama('example',{input:'example',instructions:'test',max_output_tokens:100},{fast});
  assert.deepEqual(calls.map(c=>c.keep_alive),['3m','3m']);
  if(process.platform==='darwin')assert.equal(calls[0].options.num_gpu,undefined);
});
