import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openAcademicCorpus } from '../src/academic-corpus.js';
import { scientificTokensPreserved } from '../src/academic-review.js';
import { planRewrite } from '../src/rewrite-plan.js';
import { reviewText } from '../src/review.js';
import { chemicalTerms, chemicalPatterns } from '../src/chemical-library.js';

const corpus=openAcademicCorpus();
test.after(()=>corpus.close());
const source='We evaluated the effect of transmembrane pressure (TMP) on water flux during nanofiltration.';

test('proofreading preserves every indexed English term and alias in both dialects',async()=>{
  const phrases=corpus.find('','','term').flatMap(row=>[row.heading,...row.aliases])
    .filter(s=>/^[a-zA-Z -]+$/.test(s));
  const text=phrases.join('. ')+'. We measured teh permeance of the retentate after desorption.';
  for(const dialect of ['en-US','en-GB']){
    const {issues}=await reviewText(text,{dialect,dictionary:[]},'',Infinity);
    assert.deepEqual(issues.filter(i=>i.category==='Spelling').map(i=>i.original),['teh']);
  }
});

test('the bilingual library distinguishes project guidance from indexed papers',()=>{
  const terms=corpus.find('','','term'), patterns=corpus.find('','','pattern');
  assert.ok(terms.length>=199 && patterns.length>=80);
  assert.equal(new Set(patterns.map(row=>row.group)).size,7);
  for(const rows of [terms,patterns]){
    assert.equal(new Set(rows.map(row=>row.heading)).size,rows.length);
    for(const row of rows){
      assert.match(row.zh,/\p{Script=Han}/u);
      assert.ok(row.note && row.example);
      if(row.kind==='pattern'){
        assert.match(row.example,/\[[^\]]+\]/);
        for(const tag of row.topics)assert.ok(corpus.termNames.includes(tag));
      }
    }
  }
  for(const {label} of chemicalTerms)assert.deepEqual(terms.find(row=>row.heading===label).sources,[]);
  for(const {heading} of chemicalPatterns)assert.deepEqual(patterns.find(row=>row.heading===heading).sources,[]);
});

test('exact names and acronyms rank before matches in notes, including Chinese aliases',()=>{
  for(const [query,heading] of [
    ['膜污染','membrane fouling'],['纳米过滤','nanofiltration'],['tmp','transmembrane pressure'],
    ['CFD','computational fluid dynamics'],['TEA','techno-economic analysis'],['cross‑flow velocity','cross-flow velocity']
  ])assert.equal(corpus.find(query,'','term')[0].heading,heading);
  assert.equal(corpus.find('膜污染','results','pattern')[0].heading,'Water flux after cleaning');
  assert.equal(corpus.find('TMP','methods','pattern')[0].heading,'Cross-flow sampling conditions');
  assert.equal(corpus.find('TMP','response','pattern').length,0);
});

test('passage matching uses whole terms in original spelling and filters templates by section',()=>{
  const {terms,patterns}=corpus.recommend(source,'methods');
  assert.ok(terms.some(t=>t.surface==='transmembrane pressure'));
  assert.ok(patterns.some(p=>p.heading==='Cross-flow sampling conditions'));
  assert.ok(patterns.every(p=>p.group==='methods'));
  assert.equal(corpus.recommend('TMP','methods').terms[0].surface,'TMP');
  assert.equal(corpus.recommend('A cup of tea. tmp TMPX','auto').terms.length,0);
  assert.equal(corpus.recommend('A cup of tea.','methods').patterns.length,0);
  assert.ok(corpus.protectedTerms('We measured cross‑flow velocity.').includes('cross‑flow velocity'));
  assert.ok(corpus.protectedTerms('We measured cross-flow velocity.').includes('cross-flow velocity'));
});

test('smart polishing carries only verbatim terms and rejects changes to filtration process',()=>{
  const plan=planRewrite(source,'academic',{depth:'smart',corpus});
  assert.ok(plan.fields.protectedTerms.includes('transmembrane pressure'));
  assert.ok(plan.fields.protectedTerms.includes('TMP'));
  assert.ok(plan.fields.protectedTerms.every(s=>source.includes(s)));
  assert.doesNotMatch(JSON.stringify(plan.fields),/Cross-flow sampling conditions|\[feed\]/);
  assert.equal(scientificTokensPreserved(source,source.replace('nanofiltration','ultrafiltration'),corpus.termNames),false);
  assert.equal(scientificTokensPreserved(source,source.replace('evaluated','assessed'),corpus.termNames),true);
});
