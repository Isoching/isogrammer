import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compareChemistry,rejectedReason} from '../src/chem-compare.js';
import {localFiles,trialStatus} from '../src/chem-runtime.js';
import {allowedTool} from '../src/remote-routes.js';

const original='We carried out an investigation of the effect of transmembrane pressure on water flux during nanofiltration.';
const polished='We investigated the effect of transmembrane pressure on water flux during nanofiltration.';

test('local comparison preserves the control, the original source and locked scientific terms',async()=>{
  const locks=['transmembrane pressure'];
  const input={text:original,lockedTerms:locks};
  const result=await compareChemistry(input,[],undefined,async text=>{
    assert.equal(text,original);
    return [original,polished];
  });
  assert.deepEqual(result.candidates.map(x=>[x.model,x.change,x.result]),[['base',false,original],['tuned',true,polished]]);
  assert.equal(input.text,original);
  assert.equal(rejectedReason(original,polished.replace('pressure','Pressure'),[],locks),'locked');
  assert.deepEqual(localFiles({},'win32','not-an-absolute-path'),{model:undefined,adapter:undefined,server:undefined});
  assert.deepEqual(Object.keys(trialStatus()).sort(),['missing','ready']);
  assert.equal(allowedTool('POST','chem-compare'),false);
});

test('trial rejects invalid selections before inference, honours cancellation and never returns blocked text',async()=>{
  let called=false;
  for(const invalid of [{text:'First sentence. Another sentence.'},{text:'one\ntwo'},{text:'any <|token|>'},
    {text:'a'.repeat(801)},{text:'不是英文'},{text:original,lockedTerms:['absent']},{text:original,lockedTerms:123}]){
    await assert.rejects(compareChemistry(invalid,[],undefined,async()=>{called=true;}),{status:400});
  }
  assert.equal(called,false);
  const ctl=new AbortController();
  await assert.rejects(compareChemistry({text:original},[],ctl.signal,async()=>{ctl.abort();return [original,polished];}),{name:'AbortError'});
  const result=await compareChemistry({text:original},[],undefined,async()=>['Polish: '+original,'Warto zauważyć, że nasza metoda jest oparta na analizie danych.']);
  assert.deepEqual(result.candidates.map(x=>x.reason),['format','language']);
  assert.ok(result.candidates.every(c=>c.result===original&&!c.change));
});

test('scientific guard rejects modified attribution, certainty, magnitude, direction and identity',()=>{
  for(const pair of [
    ['The process was low-cost.','The process was cost-effective.'],
    ['The adsorption performance effect of EG was evaluated.','The adsorption performance of EG was evaluated.'],
    ['It was reported that the film was stable.','We reported that the film was stable.'],
    ['The feed temperature was −15 °C.','The feed temperature was 15 °C.'],
    ['The error was < 3%.','The error was > 3%.'],
    ['The filter had 4 µm pores.','The filter had 4 nm pores.'],
    ['The rate was 3 h⁻¹.','The rate was 3 h⁻².'],
    ['The ion was Ca²⁺.','The ion was Ca⁺.'],
    ['The salt contained FeCl2.','The salt contained FeCl3.'],
    ['The rate fell by 6%.','The rate fell to 6%.'],
    ['We measured 3 mg in sample A and 4 mg in sample B.','We measured 3 mg in sample B and 4 mg in sample A.'],
    ['The inlet and outlet were 23 and 18 °C.','The outlet and inlet were 23 and 18 °C.'],
    ['The rinse affected the skin but not the support.','The rinse affected the support but not the skin.'],
    ['Heating caused expansion.','Expansion caused heating.'],
    ['The treatment might reduce fouling.','The treatment reduces fouling.'],
    ['The treatment did not affect flux.','The treatment affected flux.'],
    ['We measured the water flux using a standard method.','We measured the flow rate using a standard method.'],
  ])assert.ok(rejectedReason(...pair),pair[1]);
  assert.equal(rejectedReason('The flow rates was measured at 40 °C.','The flow rates were measured at 40 °C.'),'');
});