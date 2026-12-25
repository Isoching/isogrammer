import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectTenseConsistency } from '../public/tense-check.js';
import { quickPassageSuggestion, translationDirection } from '../public/analysis.js';

test('reports time-marker conflicts and returns the exact conjugation for active and passive clauses', () => {
  const text = 'Yesterday, we measure the pressure.\rLast week, the samples are collected.\rTomorrow, we recorded the mass.\rIn 2018, the samples will be heated to 25 °C.';
  const changes = inspectTenseConsistency(text);
  assert.deepEqual(changes.map(({ original, replacement, severity }) => [original, replacement, severity]), [
    ['measure', 'measured', 'error'], ['are', 'were', 'error'], ['recorded', 'will record', 'error'], ['will be', 'were', 'error']
  ]);
  assert.ok(changes.every(item => item.message && text.slice(item.start, item.start + item.original.length) === item.original));
});

test('shows a warning for one ongoing sequence and keeps expected paper tense changes out of the results', () => {
  const text = 'Methods\rWe measured the pressure. We then record the temperature. We collected the samples and compare the results.\r' +
    'We measured the pressure to test and compare the results.\rWe recorded the first set. We measure pressure every day.\r' +
    'Discussion\rWe compared the two models. We use the revised model in our ongoing work. Figure 2 shows the pressure.';
  assert.deepEqual(inspectTenseConsistency(text).map(({ original, replacement, severity, evidence }) => [original, replacement, severity, evidence]), [
    ['record', 'recorded', 'warning', 'measured'], ['compare', 'compared', 'warning', 'collected']
  ]);
  assert.deepEqual(inspectTenseConsistency('Tomorrow, we measure the pressure.\rWe have tested both samples.\r“We measure the pressure,” they reported.'), []);
  const [error, warning] = inspectTenseConsistency('Yesterday, we measure the pressure. We then record the temperature.');
  assert.equal(error.severity, 'error');
  assert.equal(warning.evidence, 'Yesterday');
  assert.equal(warning.evidenceKind, 'time');
  assert.match(warning.message, /time expression/);
});

test('selection translation chooses the appropriate target language for a word, term or sentence', () => {
  assert.equal(translationDirection('membrane'), 'en-zh');
  assert.equal(translationDirection('The pressure was 2 bar.'), 'en-zh');
  assert.equal(translationDirection('膜'), 'zh-en');
  assert.equal(translationDirection('本实验测定了 CO₂ 的渗透系数。'), 'zh-en');
  assert.equal(translationDirection('We translated 膜 as membrane.'), 'en-zh');
  assert.equal(translationDirection('14.2'), null);
  assert.equal(quickPassageSuggestion('water permeance', 'en-zh').replacement, '水渗透系数');
});

test('quick polish separates register, academic structure and concision', () => {
  const sample = 'We repeated the measurements in order to compare the samples.';
  const edits = ['conversational', 'academic', 'shorten'].map(mode => quickPassageSuggestion(sample, mode));
  assert.deepEqual(edits.map(item => item.replacement), [
    'We took the measurements again to compare the samples.',
    'To compare the samples, we repeated the measurements.',
    'We repeated the measurements to compare the samples.'
  ]);
  assert.equal(new Set(edits.flatMap(item => item.messages)).size, 3);
});
