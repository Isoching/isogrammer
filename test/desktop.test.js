import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createHandlers } from '../src/server.js';
import { desktopAction, extensionOrigin, safeRevision } from '../src/desktop.js';
import { openAcademicCorpus } from '../src/academic-corpus.js';

test('desktop dictionary and live local checks never invoke a model, and keep selection padding', async () => {
  const noModel = { respond: assert.fail, fastRespond: assert.fail };
  for (const [text,result] of [[' 选择性 ', ' selectivity '], ['adsorption', '吸附']]) {
    const answer = await desktopAction({ action:'translate', scene:'email', text }, noModel);
    assert.equal(answer.result,result);
    assert.equal(answer.route,'local');
  }
  const corrections = await desktopAction({action:'check',text:'We have the the results.'},noModel);
  assert.equal(corrections.result,'We have the results.');
  assert.ok(corrections.notes.includes('the the → the'));
  assert.equal((await desktopAction({action:'check',text:'She have time. They is ready.'},noModel)).result,'She has time. They are ready.');
  assert.equal((await desktopAction({action:'check',text:'The results are clear.'},noModel)).result,'');
  await assert.rejects(desktopAction({action:'translate',text:'45 °C'},noModel),e=>e.status===400);
  await assert.rejects(desktopAction({action:'draft',text:'a'.repeat(4001)},noModel),e=>e.status===400);
});

test('scene preferences alter model instructions without adding chat history or document context',async () => {
  const prompts=new Set();
  for(const scene of ['general','chat','teams','email','academic','slides']) {
    const text='Could you look at this?';
    const result=await desktopAction({action:'polish',scene,text,style:'polite',history:'SECRET'},{
      respond: async request=>{
        assert.deepEqual(JSON.parse(request.input),{original:text});
        assert.doesNotMatch(JSON.stringify(request),/SECRET/);
        assert.match(request.instructions,/courteous/);
        prompts.add(request.instructions);
        return 'Could you take a look at this?';
      }
    });
    assert.equal(result.result,'Could you take a look at this?');
  }
  assert.equal(prompts.size,6);
  const answer=await desktopAction({action:'translate',scene:'chat',text:'明天见面吗？'},{
    fastRespond:async request=>{
      assert.match(request.instructions,/personal chat/);
      return 'Shall we meet tomorrow?';
    }
  });
  assert.equal(answer.result,'Shall we meet tomorrow?');
  let attempt=0;
  const fixed=await desktopAction({action:'translate',scene:'email',text:'您方便吗？'},{
    fastRespond:async()=>++attempt===1?'You would be convenient?':'Would you be available?'
  });
  assert.equal(fixed.result,'Would you be available?');
});

test('draft retries when the model makes up an attachment, prior agreement, or deadline',async()=>{
  let count=0;
  const response=await desktopAction({action:'draft',text:'Ask them to review the report tomorrow.'},{
    respond:async()=>++count===1?'As agreed, review the attached report by tomorrow.':'Could you review the report tomorrow?'
  });
  assert.equal(response.result,'Could you review the report tomorrow?');
});

test('unsafe revisions do not silently change numbers, timing, promises, questions, or negation',async () => {
  for (const [before,after] of [
    ['We may discuss this tomorrow.','We will discuss this tomorrow.'],
    ['We can discuss it tomorrow.','Discussion scheduled for tomorrow.'],
    ['Can we meet at 2?','Can we meet at 3?'],
    ['Can we meet tomorrow?','Can we meet today?'],
    ['Can we meet?','We can meet.'],
    ['I did not see it.','I saw it.'],
    ['发到 a@example.org','发到 b@example.org'],
    ['请确认时间。','Please confirm the time.']
  ]) assert.equal(safeRevision(before,after),false);
  await assert.rejects(desktopAction({action:'polish',text:'Can we meet at 2?'},{respond:async()=> 'Can we meet at 3?'}),e=>e.status===422);
  const suggestion = await desktopAction({action:'suggest', text:'Can we meet'}, {fastRespond:async()=>'tomorrow?',respond:assert.fail});
  assert.equal(suggestion.result,'tomorrow?');
});

test('the extension can only reach the desktop route, which keeps working locally when only cloud is configured',async t=>{
  const config={http:true,openai:{apiKey:'fake'},copyleaks:{},languageTool:'https://example.org'};
  const corpus=openAcademicCorpus();
  const server=createServer(createHandlers(config,{},corpus).main).listen(0,'127.0.0.1');
  await once(server,'listening');
  config.port=server.address().port;
  t.after(async()=>{ await new Promise(done=>server.close(done)); corpus.close(); });
  const send=globalThis.fetch;
  let external=0;
  t.mock.method(globalThis,'fetch',async()=>{external++;throw new Error('unexpected external call');});
  const post=(action,text,origin=extensionOrigin,path='desktop')=>send('http://127.0.0.1:'+config.port+'/api/'+path,
    {method:'POST',headers:{'X-Isogrammer':'1','Content-Type':'application/json',Origin:origin},body:JSON.stringify({action,text})});
  assert.equal((await post('check','message','https://example.org')).status,403);
  assert.equal((await post('check','message',extensionOrigin,'passage-edit')).status,403);
  assert.equal((await post('translate','something to send','chrome-extension://not-isogrammer')).status,403);
  assert.equal((await post('translate','something to send')).status,503);
  assert.equal((await post('polish','something to send')).status,503);
  assert.equal((await (await post('translate','吸附')).json()).result,'adsorption');
  assert.equal((await (await post('check','We have the the results.')).json()).result,'We have the results.');
  assert.equal(external,0);
});
