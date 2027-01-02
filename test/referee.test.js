import test from 'node:test';
import assert from 'node:assert/strict';
import { refereeNotes, localEdits, combineReviews, spansFor, markSegments,
  rebaseQuestions, preservesReviewTerms } from '../public/referee.js';
import { annotationGroups } from '../public/word-annotations.js';
import { applyChanges } from '../public/manuscript-engine.js';
import { reviewSentenceBatch } from '../src/sentence-review.js';
import { isActionableReview } from '../public/analysis.js';

const grammar='The samples was prepared with 5 mmol of NaCl.';
const result=grammar.replace('was','were');
const sample='Methods\n'+grammar+' The mixture was stirred at room temperature.\nResults\nConversion increased by 30%. The flux was 12 ± 0.8 L m⁻² h⁻¹.\nDiscussion\nThese results conclusively prove that the catalyst is superior.';
const slice=(body,range)=>body.slice(range.start,range.end);

test('referee separates anchored author questions from actionable edits across sections',()=>{
  const paper=sample+'\nReferences\n'+sample.split('\n')[1];
  const notes=refereeNotes(paper);
  assert.deepEqual(notes.map(n=>n.original),['room temperature','increased by 30%','± 0.8','conclusively prove']);
  for (const n of notes){
    assert.equal(paper.slice(n.start,n.start+n.original.length),n.original);
    assert.equal(isActionableReview(n),false);
    assert.throws(()=>applyChanges(paper,[n]));
  }
  const edits=localEdits(paper);
  assert.equal(applyChanges(paper,edits),paper.replace('was prepared','were prepared'));
  assert.deepEqual(localEdits('“'+grammar+'” We added 5 mmol of NaCl.'),[]);
  assert.equal(refereeNotes('Add 5 moll of NaCl.')[0].original,'5 moll');
  assert.deepEqual(localEdits('Add 5 moll of NaCl.'),[]);
  assert.deepEqual(localEdits('The index i denotes the sample.'),[]);
});

test('academic copyedits condense methods without rewriting measurements, citations or reported speech',()=>{
  const source='We conducted a measurement of viscosity in order to assess the effect of temperature. We carried out an analysis of the samples.';
  const better='We measured viscosity to assess the effect of temperature. We analysed the samples.';
  const text=source+' “'+source+'”\nReferences\n'+source;
  assert.equal(applyChanges(text,localEdits(text)),text.replace(source,better));
  assert.equal(applyChanges(source,localEdits(source,true,'en-US')),better.replace('analysed','analyzed'));
  assert.equal(refereeNotes('The permeability was 30 GPU.')[0].rule,'review-metric-unit');
  assert.deepEqual(refereeNotes('The permeance was 30 GPU.'),[]);
});

test('check the surrounding prose, respect Word story offsets and reject stale text',()=>{
  const reported='Conversion increased by 30% relative to the control. Flux was 10 ± 1 (SD). Error bars denote standard deviation. The difference was statistically significant (p = 0.04).';
  assert.deepEqual(refereeNotes(reported),[]);
  assert.deepEqual(refereeNotes('p = 0.1%, p = .04, p = 0.01 and p = 1.2.').map(n=>n.original),['p = 1.2']);
  const foot='Error bars are shown. The increase was statistically significant.';
  const paper=reported+'\u0007'+foot;
  const story={text:foot,start:reported.length+1};
  const notes=refereeNotes(paper,[story]);
  assert.equal(notes[0].start,paper.lastIndexOf('Error bars'));
  assert.equal(notes.length,2);
  assert.deepEqual(refereeNotes(paper,[{...story,start:0}]),[]);
});

test('the model and local draft can agree on a concise method without borrowing the next measurement',async()=>{
  const text='We conducted a measurement of viscosity in order to assess the effect of temperature.';
  const compact='We measured viscosity to assess the effect of temperature.';
  const result=await reviewSentenceBatch({text,mode:'academic',section:'methods',provider:'Ollama',reviewer:true,
    preferences:{dialect:'en-GB',dictionary:[]},corpus:{termNames:[]},context:{after:'The temperature was 25 °C.'},
    respond:async payload=>{
      assert.equal(JSON.parse(payload.input).sentences[0].draftEdit,compact);
      return JSON.stringify({reviews:[{id:0,replacement:compact.replace('to assess','in order to assess'),
        reason:'Concise method.',anchor:'',question:''}]});
    }});
  assert.equal(result.issues[0].replacement,compact);
  assert.equal(result.issues[0].combined,true);
});

test('academic sentence review retains a safe style suggestion when the model finds no error',async()=>{
  const text='The objective of this study was to determine the water flux at 25 °C [4].';
  const better='This study aimed to determine the water flux at 25 °C [4].';
  const result=await reviewSentenceBatch({text,mode:'academic',section:'abstract',provider:'Ollama',
    preferences:{dialect:'en-GB',dictionary:[]},corpus:{termNames:['water flux']},
    respond:async payload=>{
      assert.equal(JSON.parse(payload.input).sentences[0].draftEdit,better);
      return JSON.stringify({reviews:[{id:0,replacement:'',reason:''}]});
    }});
  assert.equal(result.issues[0].replacement,better);
  assert.equal(result.issues[0].source,'Local');
});

test('word-level red marks locate the correct repeated sentence and anchor insertions',()=>{
  const first={original:grammar,replacement:result,start:0};
  const second={...first,start:grammar.length+1};
  const body=grammar+'\n'+grammar;
  assert.equal(spansFor(second)[0].start,body.lastIndexOf('was'));
  const insertion={start:0,original:'We used catalyst.',replacement:'We used a catalyst.'};
  assert.match(slice(insertion.original,spansFor(insertion)[0]),/catalyst/);
  const question={original:'samples was',start:4,note:true};
  const marks=markSegments([first,question,second]);
  assert.deepEqual(marks.map(m=>slice(body,m)),['samples was','was']);
  const focused=markSegments([first,question,second],first);
  assert.equal(focused.find(m=>m.item===first).start,body.indexOf('was'));
  assert.equal(focused.at(-1).start,body.lastIndexOf('was'));
});

test('deduplicate model edits and local notes without changing a different occurrence',()=>{
  const body=sample+'\n'+grammar;
  const first={start:body.indexOf(grammar),original:grammar,replacement:result,source:'Ollama'};
  const notes=refereeNotes(body);
  const merged=combineReviews(body,localEdits(body),[first,first,{...first,start:9}],notes.concat(notes));
  assert.deepEqual(merged.filter(i=>i.note),notes);
  const edits=merged.filter(i=>!i.note);
  assert.equal(edits.length,2);
  assert.equal(edits[0],first);
  assert.equal(applyChanges(body,edits),body.replaceAll(grammar,result));
});

test('rebase questions inside and after sentence edits without jumping to a duplicate',()=>{
  const one='We did test the control.';
  const two='We did heat the control.';
  const body=one+' '+two;
  const edits=[{start:0,original:one,replacement:'We tested the control.'},{start:one.length+1,original:two,replacement:'We heated the control.'}];
  const notes=[body.indexOf('control'),body.lastIndexOf('control')].map(start=>({start,note:true,original:'control'}));
  const updated=applyChanges(body,edits);
  assert.deepEqual(rebaseQuestions(notes,edits,updated).map(n=>n.start),[updated.indexOf('control'),updated.lastIndexOf('control')]);
  edits[0].replacement='The control was the control.';
  assert.equal(rebaseQuestions(notes,edits,applyChanges(body,edits)).length,1);
});

test('Word can mark just the changed word without offering to insert a sentence there',()=>{
  const body=grammar+' Conversion increased by 30%.';
  const edit={start:0,original:grammar,replacement:result,message:'Agreement',category:'Grammar'};
  const [group]=annotationGroups(body,[{text:body}],{scope:'document',text:body},
    [{...edit,mark:spansFor(edit)[0]},...refereeNotes(body)]);
  assert.equal(group.proposals.length,2);
  assert.equal(group.proposals[0].critique.length,3);
  assert.equal(group.proposals[0].critique.start,body.indexOf('was'));
  for(const p of group.proposals){
    assert.equal(p.critique.colorScheme,p.issue.note?'Berry':'Red');
    assert.equal(p.critique.popupOptions,undefined);
    assert.deepEqual(p.suggestions,[]);
  }
});

test('reviewer schema accepts only a literal unique anchor and a supported question, and rejects a corrupted unit',async()=>{
  const reply=async(text,anchor,question,replacement='')=>reviewSentenceBatch({text,mode:'academic',section:'results',
    provider:'Ollama',reviewer:true,preferences:{dialect:'en-GB',dictionary:[]},corpus:{termNames:[]},
    respond:async payload=>{
      assert.ok(payload.text.format.schema.properties.reviews.items.required.includes('question'));
      return JSON.stringify({reviews:[{id:0,anchor,question,replacement,reason:'Agreement'}]});
    }});
  const good=await reply(grammar,'5 mmol','该用量的选择依据是什么？',result.replace('mmol','moll'));
  assert.equal(good.issues[0].replacement,result);
  assert.equal(good.notes[0].start,grammar.indexOf('5 mmol'));
  assert.ok(!isActionableReview(good.notes[0]));
  for(const [anchor,question] of [['KCl','请核实？'],['NaCl','有 12 次重复吗？'],['NaCl','改为其他盐。']])
    assert.deepEqual((await reply(grammar,anchor,question)).notes,[]);
  assert.deepEqual((await reply('We used salt and salt.','salt','是哪种盐？')).notes,[]);
  const strong='These results conclusively prove that the catalyst is superior.';
  assert.equal(preservesReviewTerms(strong,strong.replace('conclusively prove','suggest')),false);
  assert.deepEqual((await reply(strong,'conclusively prove','有独立证据吗？',strong.replace('conclusively prove','suggest'))).issues,[]);
});
