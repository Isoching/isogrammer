import test from 'node:test';
import assert from 'node:assert/strict';
import { scientificSpellingMask } from '../src/chemical-dictionary.js';
import { reviewText } from '../src/review.js';
import { reviewResult } from '../src/ai.js';
import { desktopAction } from '../src/desktop.js';

function guarded(text, phrase, last=false) {
  const start=last?text.lastIndexOf(phrase):text.indexOf(phrase);
  assert.notEqual(start,-1,phrase);
  return scientificSpellingMask(text)(start,phrase.length);
}

test('ChEBI names protect whole expressions without treating each fragment as an accepted word',()=>{
  const text='Lithium hexafluorophosphate, then hexafluorophosphate. Polyethersulfone in tetrahydrofuran.';
  assert.ok(guarded(text,'hexafluorophosphate'));
  assert.ok(!guarded(text,'hexafluorophosphate',true));
  assert.ok(guarded(text,'Polyethersulfone'));
  assert.ok(guarded(text,'tetrahydrofuran'));
  assert.ok(guarded('LITHIUM  HEXAFLUOROPHOSPHATE','HEXAFLUOROPHOSPHATE'));
  for(const word of ['teh','definately','speling','recieve','seperate','accomodate','acetonitrilee','misacetonitrile']){
    assert.equal(guarded(word,word),false,word);
  }
  assert.ok(!guarded('Lithium. Hexafluorophosphate','Hexafluorophosphate'));
});

test('formula protection handles reordered elements, salt components, groups and subscripts with exact boundaries',()=>{
  for (const word of ['NaCl','NaOH','KOH','SiO2','H2O','N₂','O2','H₂SO₄','Ca(OH)₂','(NH₄)₂SO₄','Na₂SO₄','C2H5OH']){
    const text='🧪 '+ word +'.';
    const mask=scientificSpellingMask(text);
    for(let i=0; i<word.length; i++)assert.ok(mask(text.indexOf(word)+i,1),word);
  }
  for (const word of ['Nacl','naCl','CaOHx','NaClsolution','testNaCl','We','He','This','N02','CCabc']){
    assert.equal(guarded(word,word),false,word);
  }
});

test('units use numerical context, preserve case and leave neighboring text editable',()=>{
  for(const word of ['ppq','kbar','scf/h','cmol/L','mrem','kPa','MPa','μmol','µmol']){
    for(const prefix of ['5 ','1.5\u00a0','2e-3 ','30']){
      const text=prefix+word+' in teh sample.';
      assert.ok(guarded(text,word),text);
      assert.ok(!guarded(text,'teh'),text);
    }
  }
  for (const [text,word] of [['The bar closed.','bar'],['3 mpa','mpa'],['at 2 in the morning','in'],['12 kbarsxyz','kbarsxyz'],['a5 kbar','kbar']]){
    assert.equal(guarded(text,word),false,text);
  }
});

test('desktop proofreading fixes the surrounding English and preserves chemicals and units locally',async()=>{
  for(const dialect of ['en-US','en-GB']){
    const text='The samples was prepared in dimethyl sulfoxide. We used 8 cmol of ethanol at 1 kbar. We found 3 ppq in teh solution.';
    const actual=await desktopAction({action:'check',text,dialect},{respond:assert.fail,fastRespond:assert.fail});
    assert.equal(actual.result,text.replace('was','were').replace('teh','the'));
    assert.deepEqual(actual.notes,['was → were','teh → the']);
    const review=await reviewText('The flow rate was 9 scf/h. The dose was 5 mrem.',{dialect,dictionary:[]});
    assert.deepEqual(review.issues,[]);
  }
});

test('provider spelling suggestions cannot overwrite part of a chemical or a measured unit',async t=>{
  const text='🧪 Lithium hexafluorophosphate and H₂SO₄ at 3 kbar. Check teh sample.';
  const changes=[['hexafluorophosphate','phosphate'],['H₂SO','H2SO'],['kbar','bar']];
  const matches=changes.map(([word,value])=>({offset:text.indexOf(word),length:word.length,replacements:[{value}],
    message:'Spelling',rule:{issueType:'misspelling'}}));
  t.mock.method(globalThis,'fetch',async()=>Response.json({matches}));
  const review=await reviewText(text,{dialect:'en-US',dictionary:[]},'test');
  assert.deepEqual(review.issues.map(e=>e.original),['teh']);
  const issues=[...changes,['teh','the']].map(([original,replacement])=>({original,replacement,category:'Spelling',message:'Spelling'}));
  assert.deepEqual(reviewResult(text,JSON.stringify({issues})).issues.map(i=>i.original),['teh']);
});
