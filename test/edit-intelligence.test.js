import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnosePassage, rankEdits } from '../public/edit-intelligence.js';

test('academic prose distinguishes indirect causal wording from a plain observation',()=>{
  assert.match(diagnosePassage('Cooling led to a reduction in energy use.','academic').goal,/direct verb for the effect/);
  assert.deepEqual(diagnosePassage('Energy use decreased during cooling.','academic').issues,[]);
});

test('diagnosis distinguishes clean prose from comparative, causal and ambiguous claims', () => {
  const clean = diagnosePassage('We rinsed the samples.', 'academic', { section: 'methods' });
  assert.deepEqual(clean.issues, []);
  assert.equal(clean.risk, 'low');
  assert.match(clean.goal, /order of operations/);
  for (const text of ['The flux was higher than expected.', 'The flux rose by 15%.',
    'This increase proves that the treatment works.', 'The change was attributed to porosity.']) {
    assert.equal(diagnosePassage(text, 'academic').risk, 'high');
  }
  const result = diagnosePassage('This increase proves that the treatment works.', 'academic', { section: 'discussion' });
  assert.match(result.issues[0].en, /proves/);
  assert.match(result.issues[1].zh, /指代/);
  assert.match(result.goal, /strength of evidence/);
});

test('detects repeated openings only at adjacent sentence boundaries and never copies context into model instructions', () => {
  const text = 'The samples were measured again.';
  const context = { before: 'The samples were dried in a secret chamber.' };
  const result = diagnosePassage(text, 'academic', context);
  assert.match(result.issues[0].zh, /相邻句/);
  assert.doesNotMatch(result.goal, /secret|The samples/);
  const changed = 'We measured the samples again.';
  const [preferred] = rankEdits(text, ['The samples were remeasured.', changed], 'academic', context);
  assert.equal(preferred.text, changed);
  assert.match(preferred.reason.en, /opening/);
  assert.deepEqual(diagnosePassage(text, 'academic', { before: 'The samples were' }).issues, []);
});

test('paragraph mode identifies repetition inside a passage and recognises a merged sentence', () => {
  const text = 'The samples were dried. The samples were weighed.';
  const plan = diagnosePassage(text, 'paragraph', { section: 'methods' });
  assert.match(plan.goal, /order of events/);
  assert.match(plan.issues[0].zh, /相邻句/);
  const [edit] = rankEdits(text, ['The samples were dried and weighed.'], 'paragraph');
  assert.equal(edit.key, 'restructure');
  assert.match(edit.reason.en, /2 to 1/);
});

test('results section favours the observation, keeps figure abbreviations in one sentence and explains the movement', () => {
  const text = 'As shown in Fig. 4, water permeance increased.';
  const direct = 'Water permeance increased (Fig. 4).';
  const aboutFigure = 'Fig. 4 shows increased water permeance.';
  const context = { section: 'results', preferred: aboutFigure };
  const { issues, goal } = diagnosePassage(text, 'academic', context);
  assert.match(issues[0].en, /Fig\. 4/);
  assert.match(goal, /observation/);
  const [best] = rankEdits(text, [aboutFigure, direct], 'academic', context);
  assert.equal(best.text, direct);
  assert.equal(best.key, 'restructure');
  assert.match(best.reason.zh, /Fig\. 4/);
  assert.doesNotMatch(best.reason.en, /sentence count/);
});

test('distinguishes an impersonal preamble from a pronoun and respects the requested register', () => {
  const text = 'It can be clearly seen from Fig. 4 that water flux got higher.';
  const context = { section: 'results' };
  const { issues } = diagnosePassage(text, 'academic', context);
  assert.deepEqual(issues.map(issue => issue.zh.includes('指代')), [false, false]);
  assert.match(issues[1].zh, /口语/);
  assert.equal(diagnosePassage(text, 'conversational', context).issues.length, 1);
  const direct = 'Water flux increased (Fig. 4).';
  const [best] = rankEdits(text, ['Water flux got higher (Fig. 4).', direct], 'academic', context);
  assert.equal(best.text, direct);
  assert.match(best.reason.zh, /Fig\. 4/);
});

test('ranking is stable, removes duplicates and explains shortening from observed wording', () => {
  const text = 'We repeated the tests in order to compare the samples.';
  const edited = 'We repeated the tests to compare the samples.';
  const other = 'We repeated the tests to compare these samples.';
  const options = [text, edited, other, ' ', edited, null];
  const result = rankEdits(text, options, 'shorten');
  assert.deepEqual(result.map(item => item.text), [edited, other]);
  assert.equal(result[0].key, 'concise');
  assert.match(result[0].reason.zh, /in order to/);
  assert.match(result[0].reason.en, /10 to 8/);
  assert.equal(options.length, 6);
  assert.deepEqual(rankEdits(text, [], 'shorten'), []);
});

test('history and model recommendation affect close calls but cannot outvote clear errors', () => {
  const text = 'We examined the samples after treatment.';
  const minimal = 'We examined the specimens after treatment.';
  const changed = 'After treatment, we examined the samples.';
  const typo = 'After treatment, we examined teh samples.';
  const options = [minimal, changed, typo];
  const learned = { learned: { restructure: 10000, minimal: 0, concise: 0 } };
  assert.equal(rankEdits(text, options, 'academic')[0].text, minimal);
  assert.equal(rankEdits(text, options, 'academic', {}, learned)[0].text, changed);
  assert.equal(rankEdits(text, options, 'academic', { preferred: minimal }, learned)[0].text, minimal);
  assert.equal(rankEdits(text, options, 'academic', { preferred: typo }, learned).at(-1).text, typo);
  const first = rankEdits(text, options, 'rewrite')[0];
  assert.equal(first.text, changed);
  assert.ok(first.reason.en && first.reason.zh && first.strategy.en && first.strategy.zh);
});

test('ranks against ornate substitutions and gives concrete reasons for lexical edits', () => {
  const result = rankEdits('We selected the membrane.', ['We utilised the membrane.', 'We used the membrane.'], 'academic');
  assert.equal(result[0].text, 'We used the membrane.');
  assert.match(result[0].reason.en, /selected.*used/);
});

test('translation diagnosis is separate from monolingual style checks and term explanations require a match', () => {
  const text = 'We measured the water flux at 25 °C.';
  const result = diagnosePassage(text, 'en-zh', { section: 'results' });
  assert.equal(result.risk, 'high');
  assert.match(result.goal, /Translate/);
  assert.deepEqual(result.issues, []);
  const [candidate] = rankEdits(text, ['我们在 25 °C 下测量了水通量。'], 'en-zh');
  assert.match(candidate.reason.zh, /水通量/);
  assert.equal(candidate.strategy.zh, '翻译');
});
