import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext,Script} from 'node:vm';

const read=name=>readFileSync(new URL('../browser/'+name,import.meta.url),'utf8');
const context={};
runInNewContext(read('editor.js'),context);
const editor=context.isogrammerEditor;
const current=(text,offset)=>text.slice(...editor.sentence(text,offset)).trim();

test('browser sentence at caret preserves scientific abbreviations, decimals, whitespace and paragraph boundaries',()=>{
  const text='Intro. See Fig. 3 for flux at 1.5 bar. Next.\nA new line.';
  assert.equal(current(text,text.indexOf('1.5')),'See Fig. 3 for flux at 1.5 bar.');
  assert.equal(current(text,text.length),'A new line.');
  assert.equal(current('First.  ',8),'First.');
  assert.equal(current('Hidden\uFFFCOnly this.',12),'Only this.');
});

test('whole editor splitting is bounded and preserves all whitespace between pieces',()=>{
  const text=('Measurements at 1.5 bar were repeated.\r\n\r\n').repeat(290);
  const parts=editor.parts(text);
  assert.ok(parts.length>=3);
  let cursor=0,output='';
  for(const part of parts){
    assert.ok(part.text.length<=4000);
    assert.ok(part.text.endsWith('.'));
    assert.ok(part.from>=cursor);
    output+=text.slice(cursor,part.from)+part.text;
    cursor=part.to;
  }
  assert.equal(output+text.slice(cursor),text);
  for(const unsafe of ['ignore\uFFFC hidden','word '.repeat(13000),'a'.repeat(4001),'Password: values', '验证码 123456','4111 1111 1111 1111']){
    assert.equal(editor.parts(unsafe).length,0);
  }
});

test('browser context stays inside visible editor boundaries and rejects nearby sensitive data',()=>{
  assert.equal(editor.context('x'.repeat(5003),2400,2410).before.length,500);
  assert.equal(editor.context('x'.repeat(5003),2400,2410).after.length,500);
  const nearby=editor.context('hidden\uFFFCEarlier. This.\uFFFCsecret',16,21);
  assert.equal(nearby.before,'Earlier. ');
  assert.equal(nearby.after,'');
  assert.equal(editor.context('Password: private\nThis.',18,23),undefined);
});

test('worker only forwards recognised fields from the active top-frame extension',async()=>{
  new Script(read('toolbar.js'));
  const manifest=JSON.parse(read('manifest.json'));
  assert.deepEqual(manifest.permissions,['activeTab','scripting']);
  assert.deepEqual(manifest.host_permissions,['https://localhost:3000/*']);
  let message, click;
  const sent=[];
  const chrome={runtime:{id:'local',onMessage:{addListener:fn=>{message=fn;}}},
    action:{onClicked:{addListener:fn=>{click=fn;}},setBadgeText:async()=>{},setBadgeBackgroundColor:async()=>{}},
    tabs:{onRemoved:{addListener(){}},onUpdated:{addListener(){}}},
    scripting:{executeScript:async payload=>{sent.push(payload.files.join(','));return [{result:true}]}}};
  runInNewContext(read('worker.js'),{chrome,AbortController,fetch:async(url,options)=>{
    assert.equal(url,'https://localhost:3000/api/desktop');
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    assert.equal(options.headers['X-Isogrammer'],'1');
    sent.push(JSON.parse(options.body));
    return Response.json({result:'Revised.'});
  }});
  await click({id:1});
  assert.equal(sent.shift(),'editor.js,toolbar.js');
  const sender={tab:{id:1},frameId:0,id:'local'};
  const request={action:'polish',text:'We was ready.',live:true,scene:'teams',style:'concise',secret:'secret',
    context:{before:'x'.repeat(1000),after:'y'.repeat(600),unrelated:'secret'}};
  for(const invalid of [{...sender,frameId:3},{...sender,id:'other'}])message(request,invalid,assert.fail);
  message({...request,text:'x'.repeat(4001)},sender,assert.fail);
  assert.equal(sent.length,0);
  const send=data=>new Promise(resolve=>message(data,sender,resolve));
  await send(request);
  assert.deepEqual(sent.shift(),{action:'polish',text:request.text,scene:'teams',style:'concise',live:true,localOnly:true,
    context:{before:'x'.repeat(500),after:'y'.repeat(500)}});
  await send({...request,action:'rewrite'});
  assert.equal(sent.shift().action,'rewrite');
  for(const action of ['translate','check','polish']){
    await send({action,text:request.text,localOnly:true});
    assert.equal(sent.shift().localOnly,true);
    await send({action,text:request.text});
    assert.equal(sent.shift().localOnly,true);
  }
  await send({...request,localOnly:false});
  assert.equal(sent.shift().localOnly,true);
  await send({...request,action:'translate',live:false,localOnly:false});
  assert.deepEqual(sent.shift(),{action:'translate',text:request.text,scene:'teams',style:'concise'});
});
