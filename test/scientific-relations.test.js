import test from 'node:test';
import assert from 'node:assert/strict';
import { scientificRelationsPreserved, translationRelationsPreserved } from '../public/scientific-relations.js';
import { scientificTokensPreserved } from '../src/academic-review.js';
import { editPassage } from '../src/passage-edit.js';
import { reviewSentenceBatch } from '../src/sentence-review.js';

const sample = 'At a feed pressure of 2 bar and a temperature of 25 °C, the coated membrane showed a water permeance of 14.2 L m⁻² h⁻¹ bar⁻¹, compared with 11.8 L m⁻² h⁻¹ bar⁻¹ for the untreated membrane.';
const switched = sample.replace('14.2', '11.8').replace('with 11.8', 'with 14.2');
const checked = (source, edit) => scientificTokensPreserved(source, edit, [], [], true);

test('checks sample assignments independently of text order, conditions and unit exponents', () => {
  assert.equal(checked(sample, switched), false);
  assert.equal(checked(sample, sample.replace('coated', 'untreated').replace('the untreated membrane.', 'the coated membrane.')), false);
  assert.equal(checked(sample, 'At 25 °C and 2 bar, water permeance was 11.8 L m⁻² h⁻¹ bar⁻¹ for the untreated membrane and 14.2 L m⁻² h⁻¹ bar⁻¹ for the coated membrane.'), true);
  assert.equal(checked(sample, sample.replace(', compared with 11.8 L m⁻² h⁻¹ bar⁻¹ for the untreated membrane.',
    '. The corresponding value for the untreated membrane was 11.8 L m⁻² h⁻¹ bar⁻¹.')), true);
  assert.equal(checked(sample, 'Compared with the untreated membrane (11.8 L m⁻² h⁻¹ bar⁻¹), the coated membrane showed a water permeance of 14.2 L m⁻² h⁻¹ bar⁻¹ at 2 bar and 25 °C.'), true);
  const list = 'Membranes A and B showed permeances of 14.2 and 11.8 GPU, respectively.';
  assert.equal(scientificRelationsPreserved(list, list.replace('14.2 and 11.8', '11.8 and 14.2')), false);
  assert.equal(scientificRelationsPreserved(list, 'Membranes B and A exhibited permeances of 11.8 and 14.2 GPU, respectively.'), true);
});

test('protects relative order while allowing true inversions and fronted comparisons', () => {
  const sentence = 'The coated membrane had higher flux than the pristine membrane.';
  assert.equal(checked(sentence, sentence.replace('higher', 'lower')), false);
  assert.equal(checked(sentence, 'The pristine membrane had higher flux than the coated membrane.'), false);
  assert.equal(checked(sentence, 'The pristine membrane had lower flux than the coated membrane.'), true);
  assert.equal(checked(sentence, 'Compared with the pristine membrane, the coated membrane had higher flux.'), true);
});

test('protects direction per metric even when clauses move, and distinguishes change from endpoint', () => {
  const both = 'Flux increased while rejection decreased.';
  assert.equal(checked(both, 'Rejection rose, whereas flux fell.'), false);
  assert.equal(checked(both, 'Rejection fell, whereas flux rose.'), true);
  assert.equal(checked('Flux increased by 20%.', 'Flux rose to 20%.'), false);
  assert.equal(checked('A 20% increase in flux was observed.', 'Flux rose to 20%.'), false);
  assert.equal(checked('Pressure decreased from 4 bar to 2 bar.', 'Pressure declined from 2 bar to 4 bar.'), false);
  assert.equal(checked('Flux increased by 20%.', 'A 20% increase in flux was observed.'), true);
});

test('blocks added causality and inflated evidence without suppressing supported causal rephrasing', () => {
  const observation = 'The membrane flux increased when we adjusted the feed pressure from 2 bar to 4 bar.';
  assert.equal(checked(observation, 'Increasing the feed pressure from 2 bar to 4 bar raised the membrane flux.'), false);
  assert.equal(checked(observation, 'The membrane flux rose when the feed pressure increased from 2 bar to 4 bar.'), true);
  assert.equal(checked('Higher pressure was associated with a rise in flux.', 'Higher pressure caused a rise in flux.'), false);
  assert.equal(checked('An increase in pressure from 1 bar to 4 bar resulted in a decrease in flux.',
    'The pressure increase from 1 bar to 4 bar was associated with a decrease in flux.'), false);
  assert.equal(checked('Higher pressure led to a rise in flux.', 'Higher pressure correlated with a rise in flux.'), false);
  assert.equal(checked('Higher pressure led to a rise in flux.', 'Higher pressure caused the increase in flux.'), true);
  assert.equal(checked('This suggests pore blocking.', 'This proves pore blocking.'), false);
  assert.equal(checked('This suggests pore blocking.', 'These results suggest pore blocking.'), true);
});

test('whole-document model review filters contradictory suggestions even when identifiers match', async () => {
  for (const [text, replacement] of [
    [sample, switched],
    ['The membrane flux increased.', 'The membrane flux decreased.'],
    ['Flux rose when pressure increased.', 'The pressure increase caused a rise in flux.']
  ]) {
    const result = await reviewSentenceBatch({ text, mode: 'academic', section: 'results', provider: 'mock',
      preferences: { dialect: 'en-GB', dictionary: [] }, corpus: { termNames: [], context: () => [] },
      respond: async () => JSON.stringify({ reviews: [{ id: 0, replacement, reason: 'Lead with the result.' }] }) });
    assert.deepEqual(result.issues, []);
    assert.equal(result.reviewed, 1);
  }
});

test('selection edits and translations drop mismatched relations before model evaluation', async () => {
  for (const [mode, text, unsafe, safe] of [
    ['academic', sample, switched, sample.replace('showed', 'exhibited')],
    ['en-zh', 'Flux increased by 20%.', '通量升高至20%。', '通量升高了20%。'],
    ['zh-en', '通量下降了20%。', 'Flux increased by 20%.', 'Flux decreased by 20%.']
  ]) {
    const result = await editPassage({ mode, text, depth: 'deep', quick: true, terms: [], preferences: { dictionary: [] },
      respond: async payload => {
        const { candidates } = JSON.parse(payload.input);
        if (!candidates) return JSON.stringify({ options: [unsafe, safe] });
        assert.deepEqual(candidates, [safe]);
        return JSON.stringify({ equivalent: [true] });
      } });
    assert.deepEqual(result.options, [safe]);
  }
});

test('translation checks use shared high-confidence markers in both directions', () => {
  for (const [en, zh, correct] of [
    ['Flux increased by 20%.', '通量升高了20%。', true],
    ['Flux increased by 20%.', '通量升高至20%。', false],
    ['Flux increased to 20%.', '通量增加20%。', false],
    ['Flux did not increase.', '通量没有增加。', true],
    ['Flux did not increase.', '通量增加。', false],
    ['Flux decreased.', '通量未降低。', false],
    ['Flux increased by 20%.', '通量降低了20%。', false],
    ['The coated membrane had higher flux than the untreated membrane.', '未处理膜的通量低于涂层膜。', true],
    ['The coated membrane had higher flux than the untreated membrane.', '未处理膜的通量高于涂层膜。', false],
    ['The coated and untreated membranes showed 15 and 10 GPU, respectively.', '涂层膜和未处理膜分别为10和15 GPU。', false]
  ]) {
    assert.equal(translationRelationsPreserved(en, zh), correct, zh);
    assert.equal(translationRelationsPreserved(zh, en), correct, en);
  }
  assert.equal(translationRelationsPreserved('A rise in flux was associated with higher pressure.', '压力升高导致通量增加。'), false);
});
