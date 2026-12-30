import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewText } from '../src/review.js';
import { reviewResult } from '../src/ai.js';
import { desktopAction, safeRevision } from '../src/desktop.js';
import { scientificTokensPreserved } from '../src/academic-review.js';
import { reviewSentenceBatch } from '../src/sentence-review.js';

const grammar = 'The samples was prepared with 5 mmol of NaCl.';
const correct = grammar.replace('was', 'were');
const polish = { action: 'polish', scene: 'academic' };

test('a threshold does not imply persistence and runs cannot turn into analyses',()=>{
  const text='The concentration was below 8 ppb in both runs.';
  for(const candidate of [text.replace('runs','analyses'),text.replace('was','remained'),
    text.replace('runs','trials')]) {
    assert.equal(safeRevision(text,candidate),false);
    assert.equal(scientificTokensPreserved(text,candidate,[]),false);
  }
  assert.equal(safeRevision(text,'In both runs, the concentration was below 8 ppb.'),true);
  assert.equal(safeRevision('We conducted two trials.','We conducted three trials.'),false);
  assert.equal(safeRevision('The pump runs continuously.','The pump operates continuously.'),true);
});

test('US and UK checks preserve amount, concentration and pressure units while correcting grammar', async () => {
  for (const dialect of ['en-US', 'en-GB']) {
    const text = 'mmol mol nmol pmol fmol kmol umol µmol μmol 5 mmol/L 2 mmol·L⁻¹ 3 mmol L−1 5 ppb 1 atm';
    const review = await reviewText(text, { dialect, dictionary: [] });
    assert.deepEqual(review.issues, []);
    const answer = await desktopAction({ action: 'check', text: grammar, dialect }, { respond: assert.fail });
    assert.equal(answer.result, correct);
    assert.deepEqual(answer.notes, ['was → were']);
    assert.equal((await desktopAction({ action: 'check', text: 'We added teh sample.' }, {})).result, 'We added the sample.');
  }
});

test('a spelling service or model cannot replace a unit with a dictionary word', async t => {
  const text = 'Amounts in mmol.';
  const match = { offset: 11, length: 4, replacements: [{value:'moll'}], message: 'Spelling', rule: {issueType:'misspelling'} };
  t.mock.method(globalThis, 'fetch', async () => Response.json({matches:[match]}));
  assert.deepEqual((await reviewText(text, { dialect: 'en-US', dictionary: [] }, 'test')).issues, []);
  const output = JSON.stringify({ issues: [{ original: 'mmol', replacement: 'moll', category: 'Spelling', message: 'Spelling' }] });
  assert.deepEqual(reviewResult(text, output).issues, []);
});

test('the unit filter also checks labels without numbers and concentration denominators', async () => {
  for (const [a, b] of [['mmol', 'moll'], ['mmol/L','mmol/mL'], ['5 mmol','5 mol'], ['μmol', 'mmol'], ['ppb', 'ppm'],
    ['5mmol','5moll'], ['mmol·L⁻¹','mmol·mL⁻¹'], ['mmol L−1','mmol g−1']]) {
    const source = 'We reported the amount in ' + a + '.';
    const edit = source.replace(a, b);
    assert.equal(safeRevision(source, edit), false, edit);
    assert.equal(scientificTokensPreserved(source, edit, []), false, edit);
  }
  assert.equal(safeRevision('We added 5 mmol of NaCl.', 'We added 5 mmol of NaCl.'), true);
  assert.equal(safeRevision('We used a molecular model.', 'We used molecular models.'), true);
  const text = 'We reported the amount in mmol.';
  const bad = text.replace('mmol', 'moll');
  await assert.rejects(desktopAction({ ...polish, text }, { respond: async p => {
    assert.equal(p.text.format.name, 'passage_options');
    return JSON.stringify({options: [bad]});
  }}), e => e.status === 422);
});

test('a clear sentence can be kept after a rejected expansion without displaying the failed edit',async()=>{
  const text='We dissolved 1.8 mmol of KCl in water.';
  let calls=0;
  const result=await desktopAction({...polish,text},{respond:async p=>{
    assert.match(p.instructions,/Return up to 3/);
    return JSON.stringify({options:[++calls===1?text.replace('mmol','millimoles'):text]});
  }});
  assert.equal(calls,2);
  assert.equal(result.keep,true);
  assert.equal(result.result,'');
});

test('sentence review repairs the verb instead of changing the number of samples', async () => {
  const wrong = grammar.replace('samples', 'sample');
  const review = await reviewSentenceBatch({text: grammar, mode: 'academic', section: 'methods', provider: 'Ollama',
    corpus: {termNames: []}, preferences: {dialect: 'en-US', dictionary: []},
    context: {before: 'The control contained 2 mmol of KCl.', after: 'The solutions were stirred for 30 min.'},
    respond: async () => JSON.stringify({reviews: [{id: 0, replacement: wrong, reason: 'Agreement'}]})});
  assert.deepEqual(review.issues.map(i => i.replacement), [correct]);
  assert.equal(review.issues[0].source, 'Local');
});

test('a new concise edit is audited once even if the model and local rules suggest the same wording', async () => {
  const text = 'We conducted an analysis of the samples in order to determine their porosity.';
  const edit = text.replace('in order to', 'to');
  let checks = 0;
  const answer = await desktopAction({...polish, text}, {respond: async p => {
    const input = JSON.parse(p.input);
    if (input.candidates) {
      checks++;
      assert.deepEqual(input.candidates, [edit]);
      return JSON.stringify({equivalent: [true]});
    }
    assert.deepEqual(input.priorOptions, []);
    return JSON.stringify({options: [edit, edit]});
  }});
  assert.equal(answer.result, edit);
  assert.equal(checks, 1);
});
