import test from 'node:test';
import assert from 'node:assert/strict';
import { openAcademicCorpus } from '../src/academic-corpus.js';
import { academicPayload, academicReview, checkedAcademicResult, detectSections, scientificTokensPreserved } from '../src/academic-review.js';
import { remainingSuggestions, wordDiff } from '../public/review-diff.js';
import { readFileSync } from 'node:fs';

const corpus = openAcademicCorpus();
test.after(() => corpus.close());

test('academic corpus contains independent usage examples and traceable journal sources', () => {
  assert(corpus.counts.terms > 70);
  assert(corpus.counts.patterns > 20);
  assert.equal(corpus.counts.rules, 23);
  const [result] = corpus.find('permeance', 'methods');
  assert.equal(result.heading, 'permeance');
  assert(result.sources.some(source => source.doi === '10.1038/s44286-025-00203-z'));
  const payload = academicPayload('Methanol permeance remained stable.', 'rewrite', 'methods', {}, corpus);
  const data = JSON.parse(payload.input);
  assert(data.corpus.some(item => item.termOrIntent === 'permeance'));
  assert(data.corpus.some(item => item.termOrIntent === 'Metric definition'));
});

test('research index provides unique papers across all five journal groups and source-linked guidance', () => {
  const index = JSON.parse(readFileSync(new URL('../data/research-articles.json', import.meta.url), 'utf8'));
  const doiSet = new Set(index.studies.map(study => study.doi));
  assert.equal(doiSet.size, 120);
  assert.equal(index.studies.length, doiSet.size);
  for (const journal of corpus.counts.journals) assert.equal(corpus.find('', '', 'paper', journal).length, 24);
  assert.equal(corpus.counts.journals.length, 5);
  assert(index.studies.some(study => study.journal === 'Science'));
  assert(index.studies.some(study => study.journal === 'Nature Chemical Engineering'));
  const [term] = corpus.find('parameter estimation', '', 'term');
  assert(term.sources.every(source => doiSet.has(source.doi)));
  const matches = corpus.relatedPapers('We applied a surrogate model for parameter estimation and model validation.');
  assert(matches.length > 0 && matches.every(source => doiSet.has(source.doi)));
  assert(matches.some(source => source.terms.includes('surrogate model')));
});

test('review detects manuscript headings and only suggests changes for the selected mode', () => {
  const text = '2. Methods\rWe monitored the MWCO in order to compare the samples.\r3. Results\rAs shown in Fig. S1, methanol rejection increased under the tested conditions.';
  assert.deepEqual(detectSections(text).map(part => part.section), ['unknown', 'methods', 'results']);
  assert.deepEqual(academicReview(text, 'concise', 'auto', corpus).issues.map(issue => issue.replacement), ['to']);
  assert.deepEqual(academicReview(text, 'expand', 'auto', corpus).issues.map(issue => issue.replacement), ['molecular weight cut-off (MWCO)']);
  assert.equal(academicReview(text, 'rewrite', 'auto', corpus).issues[0].replacement,
    'Methanol rejection increased under the tested conditions (Fig. S1).');
  assert.equal(academicReview('Molecular weight cut-off (MWCO) was measured. MWCO increased.', 'expand', 'auto', corpus).issues.length, 0);
  assert.equal(academicReview('Supplementary Information\rThe SI file contains additional details.', 'expand', 'auto', corpus).issues[0].replacement,
    'Supplementary Information (SI) file');
  assert.equal(academicReview('The value may be due to uncertainty.', 'rewrite', 'auto', corpus).issues.length, 0);
  assert.equal(academicReview('The methanol permeability was 15 GPU.', 'terminology', 'results', corpus).issues[0].replacement, 'permeance');
  assert.equal(academicReview('The methanol permeability was 15 Barrer.', 'terminology', 'results', corpus).issues.length, 0);
});

test('model proposals keep measurements, units, species, attribution and reference labels', () => {
  const original = 'CO₂ permeance may reach 15 L m−2 h−1 at 30 °C (Fig. S2).';
  const safe = 'At 30 °C, CO₂ permeance may reach 15 L m−2 h−1 (Fig. S2).';
  assert.equal(scientificTokensPreserved(original, original.replace('may reach', 'may attain'), corpus.termNames), true);
  assert.equal(scientificTokensPreserved(original, safe, corpus.termNames), false);
  for (const [before, after] of [['15', '18'], ['L m', 'L cm'], ['30 °C', '30 °F'], ['CO₂', 'N₂'],
    ['permeance', 'permeability'], ['Fig. S2', 'Fig. S3'], ['may reach', 'reaches']]) {
    assert.equal(scientificTokensPreserved(original, original.replace(before, after), corpus.termNames), false);
  }
  const result = checkedAcademicResult(original, 'rewrite', JSON.stringify({ summary: '', issues: [
    { original, replacement: original.replace('15', '18'), category: 'Style', message: 'Change value' }
  ] }), corpus, [], 'Ollama');
  assert.equal(result.issues.length, 0);
});

test('word-level diff reconstructs both texts and untouched proposals survive an applied edit', () => {
  const original = 'We performed the measurements in order to compare the samples.';
  const replacement = 'We performed the measurements to compare the samples.';
  const diff = wordDiff(original, replacement);
  assert.equal(diff.filter(part => part.kind !== 'insert').map(part => part.text).join(''), original);
  assert.equal(diff.filter(part => part.kind !== 'delete').map(part => part.text).join(''), replacement);
  assert(diff.some(part => part.kind === 'equal' && part.text.includes('measurements')));
  const issues = [{ start: 0, original: 'Part A' }, { start: 7, original: 'Part B' }, { start: 14, original: 'Part C' }];
  assert.deepEqual(remainingSuggestions(issues, issues[1], 'B', 'Part A;B;Part C'), [
    { start: 0, original: 'Part A' }, { start: 9, original: 'Part C' }
  ]);
});
