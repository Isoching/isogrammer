import test from 'node:test';
import assert from 'node:assert/strict';
import {applyChanges,currentPassage,firstChange,manuscriptBatches} from '../public/manuscript-engine.js';
import {reviewSentenceBatch} from '../src/sentence-review.js';
import {desktopAction,safeRevision} from '../src/desktop.js';
import {copiesNearbyDetail} from '../src/english-claims.js';

test('article batches keep literal offsets across cells, headings, references and independent Word stories',()=>{
  const main='Methods\rFirst cell.\r\u0007Second cell.\rResults\rA measured result.\rReferences\rA paper.';
  const note='Earlier work.';
  const text=main+'\r\r'+note;
  const stories=[{text:main,start:0},{text:note,start:main.length+2}];
  const blocks=manuscriptBatches(text,{stories});
  assert.deepEqual(blocks.map(b=>b.text),['First cell.','Second cell.','A measured result.',note]);
  for(const b of blocks){
    assert.equal(text.slice(b.offset,b.offset+b.text.length),b.text);
    assert.equal(b.context.before+b.context.after,'');
  }
  assert.equal(blocks[2].context.section,'results');
  assert.equal(blocks[3].context.section,'unknown');
  assert.equal(manuscriptBatches(main,{context:false})[1].context,undefined);
});

test('live Word review visits the changed sentence first and still covers the remaining text once',()=>{
  const text='Results\nA short sentence. We changed the second sentence. The final one stays.';
  const offset=firstChange(text.replace('second','prior'),text);
  assert.equal(offset,text.indexOf('second'));
  const blocks=manuscriptBatches(text,{priority:offset});
  assert.equal(blocks[0].text,'We changed the second sentence.');
  assert.equal(blocks[0].context.before,'A short sentence.');
  assert.equal(blocks[0].context.after,'The final one stays.');
  assert.equal(blocks.sort((a,b)=>a.offset-b.offset).map(b=>b.text).join(' '),text.slice(8));
  const repeated='Long introduction. '.repeat(1000);
  const long=manuscriptBatches(repeated);
  assert.ok(long.every(b=>b.context.before.length<=500&&b.context.after.length<=500&&b.count<=8));
  assert.equal(long.reduce((n,b)=>n+b.count,0),1000);
});

test('cursor and selection edits preserve whitespace and distinguish repeated sentences',()=>{
  const text='Methods\nWe was ready.  We was ready.\nResults\nWe left.';
  const pos=text.lastIndexOf('We was');
  const item=currentPassage(text,pos+4);
  assert.equal(item.start,pos);
  assert.equal(item.context.before,'We was ready.');
  assert.equal(item.context.after,'');
  assert.equal(currentPassage(text,pos-2,pos+13,false).original,'We was ready.');
  const edit={...item,replacement:'We were ready.'};
  assert.equal(applyChanges(text,[edit]),'Methods\nWe was ready.  We were ready.\nResults\nWe left.');
  assert.throws(()=>applyChanges('NEW '+text,[edit]));
  assert.throws(()=>applyChanges(text,[edit,edit]));
  assert.equal(currentPassage('First line.\n',12),undefined);
});

test('offline typing fixes agreement without AI and avoids false positives on repeated forms',async()=>{
  const live={action:'polish',live:true};
  const fixed=await desktopAction({...live,text:'  The samples was heated to 25 °C.\n'},{respond:assert.fail});
  assert.equal(fixed.result,'  The samples were heated to 25 °C.\n');
  for(const text of ['She had had a good day.','今天的工作顺利。','The samples were heated to 25 °C.']){
    assert.equal((await desktopAction({...live,text},{})).keep,true);
  }
  const text='The samples were held at 25 °C.';
  const changed=await desktopAction({...live,text},{respond:async()=>text.replace('25','50')});
  assert.equal(changed.keep,true);
  await assert.rejects(()=>desktopAction({...live,text,context:{before:'a'.repeat(501)}},{}),/500/);
});

const context={section:'methods',before:'All samples were stored in a sealed container.',after:'The samples were analysed by microscopy.'};
const source='The samples was heated to 25 °C before the analysis.';
const fixed=source.replace('was','were');
const batch={text:source,mode:'academic',section:'auto',preferences:{dialect:'en-GB',dictionary:[]},context,
  provider:'Ollama',corpus:{termNames:[],context:assert.fail}};

test('model edits cannot add template placeholders, adjacent methods or a stronger quantifier',async()=>{
  for(const result of [fixed.replace('the analysis','[method]'),fixed.replace('the analysis','microscopy analysis'),fixed.replace('The','All')]){
    const answer=await reviewSentenceBatch({...batch,respond:async payload=>{
      const input=JSON.parse(payload.input);
      assert.deepEqual(input.nearby,context);
      assert.equal(input.section,'methods');
      assert.equal(input.corpus,undefined);
      return JSON.stringify({reviews:[{id:0,replacement:result,reason:'Edit'}]});
    }});
    assert.equal(answer.issues[0].replacement,fixed);
    assert.equal(answer.issues[0].source,'Local');
  }
  assert.equal(safeRevision('We measured the pressure.','We measured the pressure using [method].'),false);
  assert.equal(copiesNearbyDetail(source,fixed,context),false);
});

test('sentence rewrite filters nearby details before candidate verification and retains numerical claims',async()=>{
  const text='It is worth noting that the samples were heated to 25 °C before analysis.';
  const best='The samples were heated to 25 °C before analysis.';
  const result=await desktopAction({action:'rewrite',scene:'academic',text,context},{respond:async payload=>{
    const input=JSON.parse(payload.input);
    if(input.candidates){
      assert.deepEqual(input.candidates,[best]);
      return JSON.stringify({equivalent:[true]});
    }
    assert.equal(input.context.after,context.after);
    return JSON.stringify({options:[best.replace('analysis','microscopy analysis'),best.replace('25','50'),best]});
  }});
  assert.equal(result.result,best);
  assert.equal(result.usedContext,true);
});

test('aborting a batch stops any retries of incomplete model output',async()=>{
  const controller=new AbortController();
  let attempts=0;
  await assert.rejects(()=>reviewSentenceBatch({...batch,signal:controller.signal,respond:async()=>{
    attempts++;controller.abort();return JSON.stringify({reviews:[]});
  }}),{name:'AbortError'});
  assert.equal(attempts,1);
});
