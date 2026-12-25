import test from 'node:test';
import assert from 'node:assert/strict';
import {claimConflict} from '../src/english-claims.js';
import {desktopAction,safeRevision} from '../src/desktop.js';
import {scientificTokensPreserved} from '../src/academic-review.js';
import {editPassage} from '../src/passage-edit.js';
import {inferSection,rankEdits} from '../public/edit-intelligence.js';
import {planRewrite} from '../src/rewrite-plan.js';
import {wordDiff} from '../public/review-diff.js';

test('long paper paragraph keeps the original and final readings intact and highlights only the edit',()=>{
  const original='We collected the samples. '.repeat(55)+'The samples was heated. '+'We recorded the temperature. '.repeat(55);
  const clean=original.replace('was','were');
  const diff=wordDiff(original,clean);
  const read=omit=>diff.filter(p=>p.kind!==omit).map(p=>p.text).join('');
  assert.equal(read('delete'),clean);
  assert.equal(read('insert'),original);
  assert.equal(read('equal'),'waswere');
});

const sample='Flux increased by 15%, whereas rejection rose by 5%.';
const switched='Flux increased by 5%, whereas rejection rose by 15%.';
const good='Rejection rose by 5%, whereas flux increased by 15%.';
const setup={scene:'academic',action:'polish',text:sample};
const emit=options=>JSON.stringify({options});
const verify=candidates=>JSON.stringify({equivalent:candidates.map(()=>true)});

test('guards protect English measurements, scope and statistics on both surfaces',()=>{
  for(const [before,after] of [
    [sample,switched],
    ['Flux and rejection rose by 15% and 5%, respectively.','Flux rose by 5% and rejection rose by 15%.'],
    ['Flux did not increase, but rejection increased.','Flux increased, but rejection did not increase.'],
    ['Flux may rise, whereas pressure falls.','Flux rises, whereas pressure may fall.'],
    ['Temperature was 25 °C.','Temperature was 25 °F.'],
    ['We measured 5 mg/L.','We measured 5 mg/mL.'],
    ['The groups differed (p < 0.05).','The groups differed (p > 0.05).'],
    ['The model gave p = 0.2 and r = 0.5.','The model gave r = 0.2 and p = 0.5.'],
    ['The result was statistically significant.','The result was significant.'],
    ['Flux increased by 5 percentage points.','Flux increased by 5.'],
    ['These data suggest pore blocking.','These data show pore blocking.'],
    ['Only the coated samples changed.','The coated samples changed.']
  ]) {
    assert.ok(claimConflict(before,after),after);
    assert.equal(safeRevision(before,after),false,after);
    assert.equal(scientificTokensPreserved(before,after,[],[],true),false,after);
  }
  assert.equal(claimConflict(sample,good),undefined);
  assert.equal(claimConflict('Flux and rejection rose by 15% and 5%, respectively.',good),undefined);
  assert.equal(claimConflict('We recorded 15 GPU at 25 °C.','At 25 °C, we recorded 15 GPU.'),undefined);
});

test('academic desktop keeps data and selection padding, ranks edits and audits before displaying',async()=>{
  const text='It is worth noting that the water flux increased by 15%, whereas salt rejection decreased by 3% (Fig. 2).';
  const direct='The water flux increased by 15%, whereas salt rejection decreased by 3% (Fig. 2).';
  const alternative=direct.replace('The water flux','It is worth noting that the water flux').replace('whereas','while');
  const result=await desktopAction({...setup,text:'  '+text+'\n',section:'results',lockedTerms:['water flux','salt rejection']},{
    fastRespond:assert.fail,respond:async payload=>{
      const input=JSON.parse(payload.input);
      if(input.candidates){
        assert.deepEqual(input.candidates,[alternative,direct]);
        return verify(input.candidates);
      }
      assert.deepEqual(input.profile.acceptedTerms,['water flux','salt rejection']);
      assert.equal(input.context.section,'results');
      return emit([direct.replace('The water','Water'),alternative,direct.replace('15%','16%')]);
    }
  });
  assert.equal(result.result,'  '+direct+'\n');
  assert.equal(result.alternatives.length,2);
  assert.ok(result.alternatives[0].before>result.alternatives[0].after);
  assert.equal(result.locked,2);
  assert.equal(result.reviewScience,true);
});

test('quantified Word edits reject a reassignment before semantic verification and retry more conservatively',async()=>{
  let rounds=0;
  const result=await editPassage({text:sample,mode:'academic',quick:true,depth:'smart',preferences:{dictionary:[]},terms:[],
    respond:async payload=>{
      const input=JSON.parse(payload.input);
      if(input.candidates){assert.deepEqual(input.candidates,[good]);return verify(input.candidates)}
      if(++rounds===1)return emit([switched]);
      assert.match(payload.instructions,/which metric/);
      return emit([good]);
    }});
  assert.deepEqual(result.options,[good]);
});

test('no edit, unsafe output, invalid term and cancellation are distinct',async()=>{
  const res=await desktopAction(setup,{respond:async()=>emit([])});
  assert.equal(res.keep,true);
  await assert.rejects(desktopAction({...setup,lockedTerms:['missing']},{respond:assert.fail}),e=>e.status===400);
  await assert.rejects(desktopAction(setup,{respond:async()=>emit([switched])}),e=>e.status===422);
  const controller=new AbortController();
  await assert.rejects(desktopAction(setup,{signal:controller.signal,respond:async()=>{controller.abort();return emit([good]);}}),{name:'AbortError'});
});

test('author style and manual section override take priority over inferred intent',async()=>{
  assert.equal(inferSection('The samples were heated to 25 °C.'),'methods');
  assert.equal(inferSection('These findings suggest a loss of stability.'),'discussion');
  assert.equal(inferSection('The limit is unknown.'),undefined);
  const plan=planRewrite(sample,'academic',{depth:'smart'});
  assert.equal(plan.surroundings.section,'results');
  assert.equal(plan.fields.context,undefined);
  const original='We conducted an analysis of the samples in order to determine their porosity.';
  const simple='We analysed the samples to determine their porosity.';
  const [top]=rankEdits(original,['We performed an analysis of the samples to determine their porosity.',simple],'academic');
  assert.equal(top.text,simple);
  assert.match(top.reason.zh,/研究动作/);
  await desktopAction({...setup,style:'minimal',section:'abstract',dialect:'en-GB'},{respond:async p=>{
    assert.match(p.instructions,/Correct only/);
    assert.match(p.instructions,/main finding compactly/);
    assert.equal(JSON.parse(p.input).profile.english,'en-GB');
    return emit([]);
  }});
});
