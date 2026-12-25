import test from 'node:test';
import assert from 'node:assert/strict';
import { editPassage } from '../src/passage-edit.js';
import { applyTrackedEdit, replaceSelectedParagraphText } from '../public/document.js';
import { quickPassageEdit } from '../public/analysis.js';

const preferences = { dialect: 'en-GB', dictionary: [] };
const terms = ['methanol', 'permeance'];

test('polish returns distinct options, retries a short list, and preserves facts', async () => {
  const text = 'Methanol permeance measured 15 GPU at 30 °C (Fig. S1).';
  const good = ['At 30 °C, methanol permeance measured 15 GPU (Fig. S1).',
    'A methanol permeance of 15 GPU was recorded at 30 °C (Fig. S1).',
    'Figure S1 shows that methanol permeance reached 15 GPU at 30 °C.',
    'Measurements placed methanol permeance at 15 GPU at 30 °C (Fig. S1).'];
  const fixture = ['As shown in Fig. S1, methanol permeance measured 15 GPU at 30 °C.', good[1], good[3]];
  const unsupportedPurpose = 'To compare results, methanol permeance measured 15 GPU at 30 °C (Fig. S1).';
  const unsupportedAccuracy = 'Methanol permeance was accurately measured at 15 GPU and 30 °C (Fig. S1).';
  let requests = 0;
  const result = await editPassage({ text, mode: 'professional', count: 4, preferences, terms, respond: async payload => {
    const { profile, priorOptions, candidates } = JSON.parse(payload.input);
    if (candidates) {
      assert(!candidates.includes(unsupportedAccuracy));
      return JSON.stringify({ equivalent: candidates.map(candidate => candidate !== unsupportedPurpose) });
    }
    assert.equal(profile.english, 'en-GB');
    return JSON.stringify({ options: requests++ === 0 ? [text, good[1], good[1].toUpperCase(), good[2],
      unsupportedPurpose, unsupportedAccuracy, good[3].replace('15 GPU', '51 GPU'), good[3].replace('permeance', 'permeability')] : [
      priorOptions[1], ...fixture] });
  } });
  assert.deepEqual(result.options, [good[1], fixture[0], good[3]]);
  assert.equal(result.requested, 4);
  assert.equal(requests, 2);
});

test('translation checks both language directions without requiring identical terminology', async () => {
  const english = 'We measured CO₂ permeance at 30 °C.';
  const chinese = '我们在30 °C下测量了CO₂渗透系数。';
  for (const [text, mode, candidate] of [[english, 'en-zh', chinese], [chinese, 'zh-en', english]]) {
    const result = await editPassage({ text, mode, preferences, terms, respond: async () => JSON.stringify({
      options: [candidate.replace('30', '50'), candidate.replace('CO₂', 'NO₂'),
        candidate.replace('渗透系数', '渗透率').replace('permeance', 'permeability'), candidate.slice(0, -1)] }) });
    assert.deepEqual(result, { options: [candidate], requested: 1 });
  }
  await assert.rejects(editPassage({ text: english, mode: 'zh-en', preferences, terms, respond: assert.fail }), /Select Chinese/);
});

test('translation retries when a model reports an operating condition as a measurement', async () => {
  const cases = [
    ['en-zh', 'We measured the permeate flow at a feed pressure of 2 bar.',
      '我们测得进料压力为 2 bar，并测量了渗透液流量。', '我们在进料压力为 2 bar 时测量了渗透液流量。'],
    ['zh-en', '在 25 °C 下，我们测量了溶液的电导率。',
      'The measured temperature was 25 °C, and we measured the conductivity of the solution.',
      'We measured the conductivity of the solution at 25 °C.']
  ];
  for (const [mode, text, inaccurate, correct] of cases) {
    const requests = [];
    const result = await editPassage({ text, mode, quick: true, preferences, terms, respond: assert.fail,
      fastRespond: async payload => {
        requests.push(payload.input);
        return requests.length === 1 ? inaccurate : correct;
      } });
    assert.deepEqual(result.options, [correct]);
    assert.deepEqual(JSON.parse(requests[1]).rejectedOptions, [inaccurate]);
  }
  const reordered = '我们测量了在进料压力为 2 bar 时的渗透液流量。';
  const result = await editPassage({ text: cases[0][1], mode: 'en-zh', quick: true, preferences, terms, respond: assert.fail,
    fastRespond: async () => reordered });
  assert.deepEqual(result.options, [reordered]);
});

test('shorten and expand handle established academic abbreviations without a model', async () => {
  const rules = [{ mode: 'expand', phrase: 'MWCO', replacement: 'molecular weight cut-off (MWCO)' }];
  const options = { rules, preferences, terms, respond: null };
  const full = await editPassage({ ...options, text: 'MWCO', mode: 'expand' });
  const short = await editPassage({ ...options, text: 'molecular weight cut-off', mode: 'shorten' });
  assert.deepEqual(full.options, ['molecular weight cut-off (MWCO)']);
  assert.deepEqual(short.options, ['MWCO']);
});

test('expansion retries without repeating a locally rejected candidate', async () => {
  const candidate = 'We repeatedly took measurements to compare the samples more thoroughly.';
  const equivalent = 'We took the measurements again for the purpose of comparing the samples.';
  const result = await editPassage({ text: 'We repeated the measurements to compare the samples.', mode: 'expand',
    preferences, terms, respond: async payload => {
      const { priorOptions, candidates } = JSON.parse(payload.input);
      if (candidates) return JSON.stringify({ equivalent: candidates.map(value => value === equivalent) });
      return JSON.stringify({ options: priorOptions.includes(candidate) ? [equivalent] : [candidate] });
    } });
  assert.deepEqual(result.options, [equivalent]);
});

test('short requests can return one audited local-model candidate and retain the full-model fallback', async () => {
  const text = 'We compared the two results and checked both values.';
  const candidate = 'We checked both values and compared the two results.';
  const fallback = 'We checked both values while comparing the two results.';
  const prompts = [];
  const config = { text, mode: 'professional', quick: true, preferences, terms };
  const result = await editPassage({ ...config, respond: assert.fail, fastRespond: async payload => {
    const audit = payload.text?.format.name === 'passage_meaning';
    prompts.push(audit ? 'audit' : 'edit');
    return audit ? JSON.stringify({ sameMeaning: true }) : candidate;
  } });
  assert.deepEqual(prompts, ['edit', 'audit']);
  assert.deepEqual(result, { options: [candidate], requested: 1, quick: true });

  const retried = await editPassage({ ...config,
    fastRespond: async payload => payload.text ? JSON.stringify({ sameMeaning: false }) : candidate,
    respond: async payload => JSON.stringify(payload.text.format.name === 'passage_options' ?
      { options: [fallback] } : { equivalent: [true] }) });
  assert.deepEqual(retried.options, [fallback]);
  assert.deepEqual((await editPassage({ ...config, mode: 'zh-en', text: '样品在25 °C下静置了30 min。',
    fastRespond: async () => 'The sample was left at 25°C for 30 minutes.', respond: assert.fail })).options,
  ['The sample was left at 25°C for 30 minutes.']);
  assert.equal(quickPassageEdit('mass transfer', 'en-zh'), '传质');
  assert.equal(quickPassageEdit('传质', 'zh-en'), 'mass transfer');
  assert.equal(quickPassageEdit('We ran the test in order to compare results.', 'professional'), 'We ran the test to compare results.');
});

test('scientific polish keeps the experimental subject and avoids introducing causality', async () => {
  const text = 'The membrane flux got higher when we adjusted the feed pressure from 2 bar to 4 bar.';
  const correct = 'The membrane flux increased when the feed pressure rose from 2 bar to 4 bar.';
  const result = await editPassage({ text, mode: 'academic', quick: true, preferences, terms, respond: async payload => {
    if (payload.text.format.name === 'passage_meaning') {
      assert.deepEqual(JSON.parse(payload.input).candidates, [correct]);
      return JSON.stringify({ equivalent: [true] });
    }
    return JSON.stringify({ options: [
      'Increasing the feed pressure from 2 bar to 4 bar elevated the membrane flux.',
      'Flux increased when we adjusted the feed pressure from 2 bar to 4 bar.',
      correct
    ] });
  } });
  assert.deepEqual(result.options, [correct]);
});

test('tracked edits keep the prior Word setting on both success and failure', async () => {
  const seen = [];
  const document = { changeTrackingMode: 'Off', load: () => document };
  const context = { document, sync: async () => { seen.push(document.changeTrackingMode); } };
  await applyTrackedEdit(context, async () => seen.push('edit'));
  assert.deepEqual(seen, ['Off', 'TrackAll', 'edit', 'TrackAll', 'Off']);
  await assert.rejects(applyTrackedEdit(context, async () => { throw new Error('Word edit failed'); }), /failed/);
  assert.equal(document.changeTrackingMode, 'Off');
  document.changeTrackingMode = 'TrackMineOnly';
  await applyTrackedEdit(context, async () => seen.push('edit'));
  assert.equal(document.changeTrackingMode, 'TrackMineOnly');
});

test('Word selection replaces paragraph contents without reinserting paragraph marks', async () => {
  const touches = [];
  const range = { paragraphs: { items: ['Selected first', '', 'Selected last', ''].map(text => ({
    getRange(location) {
      assert.equal(location, 'Content');
      return { intersectWithOrNullObject: () => ({ load: () => ({ text, insertText: value => touches.push(value) }) }) };
    }
  })), load() { return this; } } };
  const context = { sync: async () => {} };
  await replaceSelectedParagraphText(context, range, 'Selected first\r\rSelected last\r', 'Edited first\n\nEdited last\r');
  assert.deepEqual(touches, ['Edited first', 'Edited last']);
  await assert.rejects(replaceSelectedParagraphText(context, range, 'Selected first\r', 'Edited first'), /keep the selected paragraph breaks/);
});
