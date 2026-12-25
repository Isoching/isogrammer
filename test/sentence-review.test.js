import test from 'node:test';
import assert from 'node:assert/strict';
import { groupSentenceSuggestions, reviewBatches, reviewSentences } from '../public/sentence-review.js';
import { annotationGroups } from '../public/word-annotations.js';
import { reviewSentenceBatch } from '../src/sentence-review.js';
import { reviewText } from '../src/review.js';
import { localReview, reviewReplacements } from '../public/analysis.js';
import { scientificIdentifiersPreserved } from '../src/academic-review.js';

test('whole-document review covers the last page and retains exact offsets around abbreviations and tables', async () => {
  const lead = 'Results\rAs shown in Fig. S1, methanol rejection increased.\r\u0007The results were reproduced.\r';
  const text = `${lead}${'We compared the samples in order to confirm the trend.\r'.repeat(1200)}Last sentence.`;
  const sentences = reviewSentences(text);
  assert.equal(sentences[1].original, 'As shown in Fig. S1, methanol rejection increased.');
  assert.equal(sentences[2].original, 'The results were reproduced.');
  const batches = reviewBatches(text, 2100, 10);
  assert.equal(batches.reduce((sum, batch) => sum + batch.count, 0), sentences.length);
  assert.deepEqual(batches.flatMap(batch => reviewSentences(batch.text).map(unit => ({ ...unit, start: batch.offset + unit.start }))), sentences);
  assert.equal(batches.at(-1).text.endsWith('Last sentence.'), true);
  const { issues } = await reviewText(text, { dialect: 'en-GB', dictionary: [] }, '', Infinity);
  assert.equal(issues.filter(issue => issue.original === 'in order to').length, 1200);
});

test('suggestions group by exact sentence occurrence and marks use the main Word body', () => {
  const text = 'We met in order to plan.\rWe met in order to plan.';
  const repeat = text.lastIndexOf('in order to');
  const issues = groupSentenceSuggestions(text, [{ start: repeat, original: 'in order to', replacement: 'to',
    source: 'Local', category: 'Clarity', message: 'Use a shorter phrase.' }]);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].sentenceNumber, 2);
  assert.equal(issues[0].replacement, 'We met to plan.');
  const marks = annotationGroups(text, text.split('\r').map(text => ({ text })), {
    scope: 'document', text: `${text}\r\rFooter.`, stories: [{ id: 'body', text }]
  }, issues);
  assert.equal(marks[0].proposals[0].critique.start, 0);
  assert.deepEqual(marks[0].proposals[0].critique.popupOptions.suggestions, ['We met to plan.']);
});

test('the research sample comparison has a confirmable rewrite with a specific reason and unchanged quantities', async () => {
  const text = 'At a feed pressure of 2 bar and a temperature of 25 °C, the coated membrane showed a water permeance of 14.2 L m⁻² h⁻¹ bar⁻¹, compared with 11.8 L m⁻² h⁻¹ bar⁻¹ for the untreated membrane.';
  const { issues } = await reviewText(text, { dialect: 'en-GB', dictionary: ['permeance'] }, '', Infinity);
  const change = groupSentenceSuggestions(text, issues).find(item => item.category === 'Fluency');
  assert.equal(change.original, text);
  assert.match(change.replacement, /bar⁻¹\. The corresponding water permeance for the untreated membrane was 11\.8/);
  assert.match(change.message, /comparison/);
  assert.equal(scientificIdentifiersPreserved(text, change.replacement), true);
  const marks = annotationGroups(text, [{ text }], { scope: 'document', text }, [change]);
  assert.deepEqual(marks[0].proposals[0].critique.popupOptions.suggestions, [change.replacement]);
  const unsafe = text.replace('showed', 'might have shown');
  assert.ok(!localReview(unsafe).some(issue => issue.rule === 'long-sentence'));
});

test('grouped alternatives keep their own applied reasons and support an explicit deletion', () => {
  const text = 'We used teh sample in order to compare results.';
  const edits = localReview(text);
  const ignored = { start: 0, original: text, replacement: null, category: 'Fluency', message: 'Split this sentence.' };
  const [group] = groupSentenceSuggestions(text, [...edits, ignored]);
  const change = group.changes.find(item => item.replacement === 'We used teh sample to compare results.');
  assert.deepEqual(change.messages, ['Consider a shorter phrase.']);
  assert.equal(change.category, 'Clarity');
  assert.ok(group.changes.every(item => item.messages.length && !item.messages.includes(ignored.message)));
  assert.deepEqual(groupSentenceSuggestions(text, [ignored]), []);
  assert.deepEqual(reviewReplacements({ original: 'teh', replacement: 'teh', alternatives: [null, 'teh', '', 'the\nword'] }), ['']);
});

test('model retries missing sentences and rejects changes to measured values', async () => {
  const text = 'Results\rWe measured 15 GPU.\rWe repeated the tests in order to compare the samples.\rTest complete.';
  let attempts = 0;
  const result = await reviewSentenceBatch({ text, mode: 'academic', section: 'results', provider: 'Ollama',
    preferences: { dialect: 'en-GB', dictionary: [] }, corpus: { termNames: [], context: () => ({}) },
    respond: async payload => {
      const input = JSON.parse(payload.input);
      if (attempts++ === 0) {
        assert.deepEqual(input.sentences.map(item => item.id), [0, 1, 2, 3]);
        return JSON.stringify({ reviews: [{ id: 0, replacement: 'Results.', reason: 'Add punctuation.' },
          { id: 1, replacement: 'We measured 51 GPU.', reason: 'Fix' }, { id: 3, replacement: '', reason: '' }] });
      }
      assert.deepEqual(input.sentences.map(item => item.id), [2]);
      return JSON.stringify({ reviews: [{ id: 2, replacement: 'We repeated the tests to compare the samples.', reason: 'Concise.' }] });
    }
  });
  assert.equal(result.reviewed, 4);
  assert.deepEqual(result.issues.map(issue => [issue.start, issue.replacement]),
    [[text.indexOf('We repeated'), 'We repeated the tests to compare the samples.']]);
});
