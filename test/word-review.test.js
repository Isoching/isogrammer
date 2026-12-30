import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewPlan, wordEditParts, writeReviewRanges } from '../public/document.js';
import { workspaceFile } from '../remote/office.mjs';

const sentence='The samples was prepared with 5 mmol of NaCl.';
const fixed=sentence.replace('was','were');
const second='We conducted a measurement of viscosity.';
const text=sentence+' '+second;
const changes=[
  {start:sentence.length+1,original:second,replacement:'We measured viscosity.'},
  {start:0,original:sentence,replacement:fixed}
];

test('Word language edits keep unchanged runs, and the inverse restores original positions',()=>{
  assert.deepEqual(wordEditParts(sentence,fixed),[
    {start:12,original:'was',replacement:'were',where:'Replace'}
  ]);
  const plan=reviewPlan(text,changes);
  assert.equal(plan.after,fixed+' We measured viscosity.');
  assert.equal(reviewPlan(plan.after,plan.inverse).after,text);
  assert.throws(()=>reviewPlan(text,[{...changes[0],note:true}]));
  assert.throws(()=>reviewPlan(text,[changes[1],changes[1]]));
  assert.throws(()=>reviewPlan(' '+text,changes));
});

test('Word resolves all ranges before editing and aborts if the author types during search',async()=>{
  const writes=[];
  const context={sync:async()=>{}};
  const range=text=>({
    text,load(){return this;},select(){},
    search(term){
      assert.ok(text.includes(term));
      return {items:[range(term)],load(){}};
    },
    insertText(value,where){writes.push([text,value,where]);return this;},
    delete(){writes.push([text,'','Delete']);}
  });
  const read=value=>({text:value,stories:[{id:'body',start:0,text:value,range:range(value)}]});
  const snapshot={scope:'document',text};
  let reads=0;
  await assert.rejects(writeReviewRanges(context,snapshot,changes,async()=>read(++reads===1?text:' '+text)),/changed/);
  assert.equal(reads,2);
  assert.deepEqual(writes,[]);
  await writeReviewRanges(context,snapshot,changes,async()=>read(text));
  assert.deepEqual(writes.at(-1),['was','were','Replace']);
  assert.ok(writes.every(([original])=>!original.includes('NaCl')));
});

test('the paired web workspace serves the review pane and its imported modules',async()=>{
  const pending=new Set(['/workspace','/app.js']);
  for(const path of pending){
    let content;
    const ok=await workspaceFile(path,{writeHead(status){assert.equal(status,200);},end(body){content=body.toString();}});
    assert.equal(ok,true,path);
    if(path==='/workspace')assert.match(content,/id="word-apply"/);
    for(const [,name] of content.matchAll(/from ['"]\.\/([\w-]+\.js)['"]/g))pending.add('/'+name);
  }
  assert.ok(pending.has('/referee.js'));
});
