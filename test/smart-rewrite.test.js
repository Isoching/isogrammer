import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createHandlers } from '../src/server.js';
import { editPassage } from '../src/passage-edit.js';
import { scientificTokensPreserved } from '../src/academic-review.js';
import { openAcademicCorpus } from '../src/academic-corpus.js';
import { matchesRequest, planRewrite } from '../src/rewrite-plan.js';
import { normalizeCounts, readCounts, recordChoice, resetCounts } from '../public/edit-preferences.js';

const profile = { dialect: 'en-GB', dictionary: [] };
const source = 'The membrane flux got higher when the feed pressure rose from 2 bar to 4 bar.';
const good = 'The membrane flux increased when the feed pressure rose from 2 bar to 4 bar.';
const base = { text: source, depth: 'smart', mode: 'academic', quick: true, preferences: profile, terms: [] };
const context = { section: 'results', heading: 'Results', before: 'We studied pressure effects.', after: 'See Table 3.' };
const emit = options => JSON.stringify({ options });
const audit = (equivalent, preferred) => JSON.stringify({ equivalent, preferred });

test('Smart diagnoses before calling the main model, excludes unsafe candidates and ranks before truncation', async t => {
  const corpus = openAcademicCorpus();
  t.after(() => corpus.close());
  const result = await editPassage({ ...base, context, corpus, fastRespond: assert.fail, respond: async payload => {
    const input = JSON.parse(payload.input);
    assert.deepEqual(input.context, context);
    if (input.candidates) {
      assert.deepEqual(input.candidates, [source.replace('got higher', 'went up'), good]);
      return audit([true, true]);
    }
    assert.equal(input.passage, source);
    assert.match(payload.instructions, /Lead with the observation/);
    assert.ok(input.protectedTerms.includes('flux'));
    assert.doesNotMatch(payload.input, /transported component/);
    return emit([good.replace('increased', 'decreased'), source.replace('got higher', 'went up'), good]);
  } });
  assert.equal(result.route, 'main');
  assert.ok(result.usedContext);
  assert.equal(result.section, 'results');
  assert.deepEqual(result.options, [good]);
  assert.match(result.choices[0].reason.zh, /got higher/);
  assert.ok(result.issues[0].zh);
});

test('Quick sends no neighbours and permits the fast path even for quantified selections', async () => {
  const calls = [];
  const result = await editPassage({ ...base, depth: 'quick', context, respond: assert.fail, fastRespond: async payload => {
    calls.push(payload.input);
    return payload.text ? JSON.stringify({ sameMeaning: true }) : good;
  } });
  assert.equal(calls.length, 2);
  assert.ok(calls.every(input => !input.includes(context.before)));
  assert.deepEqual(result.options, [good]);
});

test('Deep uses the independent model preference only for semantically valid candidates', async () => {
  const variants = ['We ran the tests.', 'We did the tests.', 'We redid the tests.'];
  for (const preferred of [2, 3]) {
    const result = await editPassage({ ...base, text: 'We conducted the tests.', depth: 'deep', fastRespond: assert.fail,
      respond: async payload => {
        if (!payload.text.format.schema.properties.equivalent) return emit(variants);
        assert.ok(payload.text.format.schema.properties.preferred);
        return audit([true, true, false], preferred);
      } });
    assert.equal(result.options[0], variants[preferred === 2 ? 1 : 0]);
  }
});

test('Refinement preserves the original as the authority and rejects a repeated draft', async () => {
  const refinement = { draft: good, instruction: '请将条件放在句首' };
  const edit = 'When the feed pressure rose from 2 bar to 4 bar, the membrane flux increased.';
  const result = await editPassage({ ...base, refinement, respond: async payload => {
    const input = JSON.parse(payload.input);
    if (input.candidates) {
      assert.equal(input.source, source);
      assert.equal(input.request, refinement.instruction);
      assert.deepEqual(input.candidates, [edit]);
      return audit([true]);
    }
    assert.deepEqual(input.refinement, refinement);
    assert.equal(input.passage, source);
    return emit([good, good.replace('4 bar', '6 bar'), edit]);
  } });
  assert.deepEqual(result.options, [edit]);
  await assert.rejects(editPassage({ ...base, refinement: { ...refinement, instruction: 'x'.repeat(401) }, respond: assert.fail }), /400/);
  await assert.rejects(editPassage({ ...base, context: { after: 'x'.repeat(501) }, respond: assert.fail }), /500/);
});

test('A no-edit recommendation is distinct from suggestions rejected by the checks', async () => {
  const noChange = await editPassage({ ...base, respond: async () => emit([]) });
  assert.equal(noChange.keep, true);
  assert.deepEqual(noChange.options, []);
  const blocked = await editPassage({ ...base, respond: async () => emit([good.replace('4 bar', '8 bar')]) });
  assert.equal(blocked.keep, false);
  assert.deepEqual(blocked.options, []);
});

test('Explicit follow-up constraints are enforced even if the model prefers the wrong version', async () => {
  const text = 'The water permeance of the modified membrane was higher than that of the pristine membrane (Fig. 4).';
  const refinement = { draft: text, instruction: '请用 The modified membrane 作句子的主语，图号放在句末。' };
  const best = 'The modified membrane exhibited higher water permeance than the pristine membrane (Fig. 4).';
  const result = await editPassage({ ...base, text, refinement, respond: async payload => {
    const input = JSON.parse(payload.input);
    if (!input.candidates) return emit([best, best.replace(' (Fig. 4).', ', as shown by the data.'), 'Fig. 4 shows higher water permeance for the modified membrane than for the pristine membrane.']);
    assert.deepEqual(input.candidates, [best]);
    assert.equal(payload.text.format.schema.properties.equivalent.minItems, 1);
    return audit([true]);
  } });
  assert.deepEqual(result.options, [best]);
  const short = planRewrite(text, 'academic', { depth: 'smart', refinement: { draft: best, instruction: '再简洁一点' } });
  assert.equal(matchesRequest(best, short.fields.constraints), false);
  assert.equal(matchesRequest('A short clause.', short.fields.constraints), true);
});

test('An incomplete audit cannot pass an unchecked rewrite', async () => {
  await assert.rejects(editPassage({ ...base, respond: async payload =>
    JSON.parse(payload.input).candidates ? audit([]) : emit([good]) }), /could not verify/);
});

test('Fig. typography can be restored but an actual modal or figure identifier cannot change', async () => {
  const text = 'It can be clearly seen from Fig. 4 that the membrane flux can increase.';
  const direct = 'The membrane flux can increase (Fig. 4).';
  assert.equal(scientificTokensPreserved(text, direct, []), true);
  assert.equal(scientificTokensPreserved(text, direct.replace('can increase', 'increases'), []), false);
  const result = await editPassage({ ...base, context, text, respond: async payload => {
    const input = JSON.parse(payload.input);
    if (input.candidates) {
      assert.deepEqual(input.candidates, ['Fig. 4 shows that the membrane flux can increase.', direct]);
      return audit([true, true]);
    }
    return emit(['Figure 4 shows that the membrane flux can increase.', 'Figure 5 shows that the membrane flux can increase.']);
  } });
  assert.deepEqual(result.options, [direct]);
});

test('Local choice counts ignore forced choices, persist only counters and can be reset', t => {
  let stored;
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    setItem: (_, value) => { stored = value; }, getItem: () => stored, removeItem: () => { stored = undefined; }
  } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
  recordChoice('minimal', ['minimal', 'minimal']);
  assert.equal(stored, undefined);
  recordChoice('minimal', ['minimal', 'concise']);
  assert.deepEqual(JSON.parse(stored), { minimal: 1, concise: 0, restructure: 0 });
  assert.equal(readCounts().minimal, 1);
  resetCounts();
  assert.deepEqual(readCounts(), normalizeCounts({ minimal: -1, restructure: 'unexpected text' }));
});

test('Cloud context requires explicit opt-in even when a client sends surrounding text', async t => {
  const config = { http: true, openai: { apiKey: 'fixture', model: 'fixture' }, copyleaks: {} };
  const corpus = openAcademicCorpus();
  const server = createServer(createHandlers(config, {}, corpus).main).listen(0, '127.0.0.1');
  await once(server, 'listening');
  config.port = server.address().port;
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    corpus.close();
  });
  const post = globalThis.fetch;
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (uri, options) => {
    assert.equal(new URL(uri).hostname, 'api.openai.com');
    const input = JSON.parse(JSON.parse(options.body).input);
    requests.push(input);
    const text = input.candidates ? audit([true]) : emit([good]);
    return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text }] }] });
  });
  for (const allowCloudContext of [false, true]) {
    requests.length = 0;
    const response = await post('http://127.0.0.1:' + config.port + '/api/passage-edit', { method: 'POST',
      headers: { 'X-Isogrammer': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...base, allowCloudContext, context }) });
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(result.options, [good]);
    assert.equal(result.usedContext, allowCloudContext);
    assert.equal(requests.length, 2);
    for (const input of requests) assert.deepEqual(input.context, allowCloudContext ? context : undefined);
  }
  requests.length = 0;
  const automatic = await post('http://127.0.0.1:' + config.port + '/api/passage-edit', { method: 'POST',
    headers: { 'X-Isogrammer': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'en-zh', text: 'Do not send.', automaticTranslation: true, expectedProvider: 'OpenAI' }) });
  assert.equal(automatic.status, 403);
  assert.deepEqual(requests, []);
  for (const endpoint of ['passage-edit', 'sentence-review']) {
    const response = await post('http://127.0.0.1:' + config.port + '/api/' + endpoint, { method: 'POST',
      headers: { 'X-Isogrammer': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...base, expectedProvider: 'Ollama', context }) });
    assert.equal(response.status, 409);
  }
  assert.deepEqual(requests, []);
});
