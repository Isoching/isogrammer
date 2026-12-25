import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import {nativeLive} from '../macos/native-live.mjs';

const origin='http://127.0.0.1:32689';
const encoded=s=>Buffer.from(s).toString('base64');
const line=(id,text='The samples was heated.')=>'live '+id+' '+encoded(text);

test('Mac native suggestions accept only explicit local messages, skipping private or unsuitable text',async()=>{
  const replies=[];
  assert.throws(()=>nativeLive('https://example.org',assert.fail));
  const worker=nativeLive(origin,s=>replies.push(s),assert.fail);
  assert.equal(worker.handle('panel'),false);
  assert.equal(worker.handle('selection abc'),false);
  assert.equal(worker.handle('live abc !!!'),true);
  const sensitive=['My password is not public','Send a@example.com the draft','验证码 123456 is private','A sample number 123456789','short','a'.repeat(550)];
  sensitive.forEach((text,i)=>worker.handle(line(i,text)));
  await wait(15);
  assert.deepEqual(replies,sensitive.map((_,i)=>'suggest '+i+' skip '));
  worker.close();
});

test('Mac live editor uses only the bound line and never discloses suggestions after focus loss',async()=>{
  const replies=[],calls=[];
  let resolve;
  const worker=nativeLive(origin,s=>replies.push(s),async(url,options)=>{
    calls.push({url,options});
    return new Promise(done=>{resolve=done});
  });
  worker.handle(line(10));
  await wait(15);
  assert.equal(calls.length,1);
  const {url,options}=calls[0];
  assert.equal(url,origin+'/api/desktop');
  assert.equal(options.headers.Origin,origin);
  assert.equal(options.redirect,'error');
  assert.deepEqual(JSON.parse(options.body),{action:'polish',live:true,localOnly:true,text:'The samples was heated.',scene:'general'});
  worker.handle('live-stop');
  assert.equal(options.signal.aborted,true);
  resolve(Response.json({result:'The samples were heated.'}));
  await wait(15);
  assert.deepEqual(replies,[]);
  worker.close();
});

test('Mac native channel uses request revisions, suppresses outdated jobs and coalesces bursts',async()=>{
  const replies=[];
  let calls=0;
  const corrected='The samples were heated.';
  const worker=nativeLive(origin,s=>replies.push(s),async()=>{
    calls++;return Response.json({result:corrected});
  });
  worker.handle(line(6));
  worker.handle(line(7));
  await wait(25);
  assert.deepEqual(replies,['suggest 7 edit '+encoded(corrected)]);
  worker.handle(line(8));
  await wait(25);
  assert.equal(calls,1);
  worker.close();
  worker.handle(line(9));
  assert.equal(calls,1);
});

test('Mac service names and live response protocol remain consistent with the package',async()=>{
  const {readFileSync}=await import('node:fs');
  const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
  const source=read('macos/Launcher.m')+read('macos/NativeLive.h');
  const plist=read('scripts/build-mac.py');
  for(const name of ['translateSelection','polishSelection','rewriteSelection','polishDocument','liveSelection']) {
    assert.ok(source.includes(name+':(NSPasteboard *)board'),name);
    assert.ok(plist.includes(name),name);
  }
  assert.ok(source.includes('AXStringForRange'));
  assert.ok(!source.includes('AXIsProcessTrustedWithOptions'));
  assert.ok(!source.includes('AXUIElementSetAttributeValue'));
});
