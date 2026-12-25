import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createGateway} from '../remote/gateway.mjs';
import {hostingArgs,browserAddress} from '../remote/start.mjs';
import {request} from 'node:http';

test('remote launcher requests a private temporary web port and identifies the browser URL',()=>{
  assert.deepEqual(hostingArgs(53001),['host','-p','53001','--protocol','http','--host-header','unchanged','--origin-header','unchanged','--labels','isogrammer-word-v1']);
  assert.throws(()=>hostingArgs(3000));
  assert.throws(()=>hostingArgs(11434));
  const target='https://abc123-53001.usw2.devtunnels.ms/';
  assert.equal(browserAddress('Hosting port 53001 at https://abc123.usw2.devtunnels.ms:53001/, '+target+' and inspect it',53001),target);
  assert.equal(browserAddress('https://abc123-53001-inspect.usw2.devtunnels.ms/',53001),undefined);
  assert.equal(browserAddress('https://abc123-53001.usw2.devtunnels.ms.example.org/',53001),undefined);
});

async function fixture(t) {
  let now=12345;
  const calls=[];
  const app=createGateway({clock:()=>now,client:async (url,init)=>{
    calls.push({url,init});
    return Response.json({version:'1.1.0',academicProvider:'Ollama',usage:{secret:1},result:'吸附',route:'local'});
  }});
  const port=await app.listen();
  assert.equal(app.server.address().address,'127.0.0.1');
  t.after(()=>new Promise(resolve=>{app.server.close(resolve);app.server.closeAllConnections();}));
  const origin='http://127.0.0.1:'+port;
  const headers={'X-Isogrammer':'1',origin,'Content-Type':'application/json'};
  const post=(path,body,extra={})=>fetch(origin+path,{method:'POST',headers:{...headers,...extra},body:JSON.stringify(body)});
  const login=async()=>{
    const res=await post('/api/pair',{code:app.code.toLowerCase().match(/.{4}/g).join('-')});
    assert.equal(res.status,200);
    const cookie=res.headers.get('set-cookie');
    assert.match(cookie,/HttpOnly; Secure; SameSite=Strict/);
    return cookie.split(';')[0];
  };
  return {post,origin,port,headers,calls,login,app,advance:ms=>{now+=ms;}};
}
test('anonymous and cross-site requests cannot operate the host, and pairing has a cooldown',async t=>{
  const {post,origin,headers,app,calls,login,advance}=await fixture(t);
  for(const name of ['api/remote','pdf.js','pdf-lib/eng.traineddata.gz']) {
    assert.equal((await fetch(origin+'/'+name,{headers})).status,401);
  }
  assert.equal((await post('/api/desktop',{})).status,401);
  for(const extra of [{origin:'https://example.org'},{origin:'https://bad.usw2.devtunnels.ms'},{'Sec-Fetch-Site':'cross-site'},{'X-Isogrammer':''}]) {
    assert.equal((await post('/api/pair',{code:app.code},extra)).status,403);
  }
  for(let i=0;i<6;i++) assert.equal((await post('/api/pair',{code:'no'})).status,403);
  assert.equal((await post('/api/pair',{code:app.code})).status,429);
  advance(61000);await login();assert.equal(calls.length,0);
});
test('only desktop tools and the PDF reader are exposed; logout and session expiry invalidate cookies',async t=>{
  const {post,origin,headers,calls,login,advance}=await fixture(t);
  const cookie=await login();
  const get=path=>fetch(origin+path,{headers:{...headers,cookie}});
  for(const path of ['/api/generate','/api/mac/word','/api/mac/quick','/api/review','/api/pull','/pdf']) {
    assert.equal((await post(path,{},{cookie})).status,404);
  }
  for(const path of ['/api/status','/api/tags','/.env','/pdf-lib/unknown.js','/index.html'])assert.equal((await get(path)).status,404);
  assert.equal((await post('/api/desktop',{action:'pull',text:'x'},{cookie})).status,400);
  assert.equal((await post('/api/desktop',{action:'translate',text:'x'.repeat(4001)},{cookie})).status,400);
  assert.equal(calls.length,0);
  const r=await post('/api/desktop',{action:'translate',scene:'pdf',text:'adsorption',url:'https://example.com',model:'unknown'},{cookie});
  assert.deepEqual(await r.json(),{result:'吸附',route:'local'});
  assert.equal(calls[0].url,'https://localhost:3000/api/desktop');
  assert.deepEqual(JSON.parse(calls[0].init.body),{action:'translate',text:'adsorption',scene:'pdf'});
  assert.deepEqual(await (await get('/api/remote')).json(),{version:'1.1.0',model:true});
  assert.match(await (await get('/pdf')).text(),/data-remote/);
  assert.equal((await get('/pdf-lib/pdf.mjs')).status,200);
  await post('/api/logout',{},{cookie});
  assert.equal((await get('/api/remote')).status,401);
  const next=await login();advance(12*3600*1000+1);
  assert.equal((await post('/api/desktop',{},{cookie:next})).status,401);
});
test('private relay must preserve an identical HTTPS origin and host',async t=>{
  const {app,port}=await fixture(t);
  const host='demo-'+port+'.usw2.devtunnels.ms';
  const send=origin=>new Promise((resolve,reject)=>{
    const req=request({hostname:'127.0.0.1',port,path:'/api/pair',method:'POST',
      headers:{Host:host,Origin:origin,'X-Isogrammer':'1','Content-Type':'application/json'}},res=>{res.resume();resolve(res.statusCode);});
    req.on('error',reject);req.end(JSON.stringify({code:app.code}));
  });
  assert.equal(await send('http://'+host),403);
  assert.equal(await send('https://foreign.usw2.devtunnels.ms'),403);
  assert.equal(await send('https://'+host),200);
});
