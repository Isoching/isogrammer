import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync,rmSync } from 'node:fs';
import { findHost,hostPort,waitForGateway } from '../macos/connector.mjs';
import { startMac } from '../macos/main.mjs';
import { createGateway } from '../remote/gateway.mjs';
import { allowedTool,connectionLabel } from '../src/remote-routes.js';

test('choose exactly one tagged Mac host, reject unrelated targets and reserved ports',()=>{
  const host={labels:[connectionLabel],hostConnections:1,tunnelId:'sample-host-456.euw'};
  const other={...host,labels:[]};
  assert.equal(findHost({tunnels:[other,host]}),host.tunnelId);
  for(const group of [[other],[host,host],[{...host,hostConnections:0}],[{...host,tunnelId:'--other'}]]) {
    assert.throws(()=>findHost({tunnels:group}));
  }
  for(const tool of ['mac/word','plagiarism','ai-detection','../generate','status','pull','tags','hooks']) {
    assert.equal(allowedTool('POST',tool),false);
  }
});

test('Mac reads the wrapped devtunnel show response as well as flat port data',()=>{
  const tunnel={hostConnections:1,labels:[connectionLabel],ports:[{portNumber:65380}]};
  assert.equal(hostPort({tunnel}),65380);
  assert.equal(hostPort(tunnel),65380);
  assert.equal(hostPort({tunnel:{ports:[{portNumber:'52442'}]}}),52442);
  assert.throws(()=>hostPort({tunnel:{...tunnel,hostConnections:0}}),/离线/);
  for(const ports of [null,[],[null],{},[...tunnel.ports,...tunnel.ports]]) {
    assert.throws(()=>hostPort({tunnel:{ports},ports:tunnel.ports}),/端口/);
  }
  for(const portNumber of [3000,3001,11434,0,1023,65536,2345.5,'5e3',[65380],null]) {
    for (const wrapped of [true,false]) {
      const info={ports:[{portNumber}]};
      assert.throws(()=>hostPort(wrapped?{tunnel:info}:info),/端口/);
    }
  }
});

test('Mac checks the gateway without sending pairing data and supports the running 1.2 host',async()=>{
  const requests=[];
  const request=async(url,opts)=>{
    requests.push([url,opts]);
    if(requests.length===1)return Response.json({error:'unauthorized'},{status:401});
    return Response.json({error:'请在远程助手首页重新配对。'},{status:401});
  };
  await waitForGateway(52442,AbortSignal.timeout(3000),request);
  assert.equal(requests.length,2);
  for(const [url,opts] of requests) {
    assert.equal(url,'http://127.0.0.1:52442/api/word/status');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.body,undefined);
    assert.deepEqual(opts.headers,{'X-Isogrammer':'1'});
  }
  await assert.rejects(waitForGateway(52442,AbortSignal.abort(),request),{name:'AbortError'});
  assert.equal(requests.length,2);
});

test('Mac connection joins the paired gateway, forwards supported editing only and revokes stale sessions',async()=>{
  const calls=[];
  const home=mkdtempSync(join(tmpdir(),'Isogrammer-link-'));
  const {listen,code,server}=createGateway({client:async(url,opts)=>{
    assert.ok(url.startsWith('https://localhost:3000/api/'));
    if(url.endsWith('/status'))return Response.json({academicProvider:'Ollama',detection:true,plagiarism:true,usage:{used:1,limit:80}});
    calls.push([url,JSON.parse(opts.body)]);
    return Response.json({route:'main',options:['修改完成']});
  }});
  const port=await listen();
  let alive=false;
  const mac=await startMac({home,port:0,request:async(url,opts)=>{
    if(url.includes(':11434/'))throw Error('No Ollama on the Mac');
    return fetch(url,opts);
  },connect:async(_root,_step,signal)=>{
    await waitForGateway(port,AbortSignal.any([signal,AbortSignal.timeout(3000)]));
    alive=true;
    return {port,alive:()=>alive,stop:()=>{alive=false;}};
  }});
  const headers={'Content-Type':'application/json','X-Isogrammer':'1',origin:mac.origin};
  const call=(tool,payload,session)=>fetch(mac.origin+'/api/'+tool,{
    method:payload?'POST':'GET',headers:{...headers,...session?{'X-Isogrammer-Link':session}:{}},body:payload?JSON.stringify(payload):undefined});
  try {
    const address='http://127.0.0.1:'+port;
    const unpaired=await fetch(address+'/workspace',{redirect:'manual'});
    assert.equal(unpaired.status,303);
    assert.equal(unpaired.headers.get('location'),'/');
    assert.equal((await fetch(address+'/api/word/status',{headers:{'X-Isogrammer':'1'}})).status,401);
    assert.equal((await call('mac/connect',{code:'invalid'})).status,409);
    assert.equal((await call('mac/connect',{code})).status,200);
    const status=await (await call('status')).json();
    assert.equal(status.remote,true);
    assert.equal(status.academicProvider,'Ollama');
    assert.equal(status.detection,false);
    assert.equal(status.plagiarism,false);
    const id=status.remoteSession;
    assert.ok(id);
    assert.equal((await call('desktop',{action:'polish',text:'Private sentence',live:true,localOnly:true},id)).status,409);
    assert.equal((await call('academic-review',{text:'old tab'})).status,409);
    assert.equal((await call('plagiarism',{text:'x'},id)).status,404);
    assert.equal((await call('ai-detection',{text:'x'},id)).status,404);
    assert.equal(calls.length,0);
    for(const tool of ['passage-edit','review','academic-review','sentence-review','citation-finder','citations/lookup',
      'citations/format','desktop','academic-corpus','rewrite','generate','ai-review']) {
      const response=await call(tool,{text:'sample'},id);
      assert.equal(response.status,200,tool);
      assert.equal(calls.at(-1)[0],'https://localhost:3000/api/'+tool);
      assert.equal(calls.at(-1)[1].text,'sample');
      if(tool==='review')assert.equal(calls.at(-1)[1].basicOnly,true);
      if(tool==='passage-edit')assert.equal(calls.at(-1)[1].expectedProvider,'Ollama');
    }
    await call('mac/disconnect',{});
    assert.equal(alive,false);
    assert.equal((await call('desktop',{text:'old tab'},id)).status,409);
    await call('mac/connect',{code});
    assert.equal((await call('desktop',{text:'old tab'},id)).status,409);
    assert.equal(calls.length,12);
  } finally {
    mac.close();server.close();server.closeAllConnections();
    rmSync(home,{recursive:true,force:true});
  }
});
