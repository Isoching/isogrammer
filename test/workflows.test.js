import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { compareSources, sentenceAt } from '../public/analysis.js';
import { literalOccurrence, previewDocument } from '../public/document.js';
import { reviewText } from '../src/review.js';
import { reviewResult } from '../src/ai.js';
import { formatCitations } from '../src/citations.js';
import { createHandlers } from '../src/server.js';
import { openStore } from '../src/store.js';

const defaults = { dialect: 'en-US', dictionary: [] };
const book = { type: 'book', title: 'Writing with Evidence', author: [{ family: 'Smith', given: 'Jane' }],
  issued: { 'date-parts': [[2024]] }, publisher: 'Example Press' };

test('proofreading returns literal offsets, dialect variants and personal dictionary exclusions', async () => {
  const text = '“Teh team” saw the the developement in order to help.';
  const { issues } = await reviewText(text, defaults);
  assert(issues.some(issue => issue.original === 'Teh' && issue.replacement === 'The'));
  assert(issues.some(issue => issue.original === 'the the'));
  assert(issues.some(issue => issue.original === 'developement' && issue.replacement === 'development'));
  for (const issue of issues) assert.equal(text.slice(issue.start, issue.start + issue.original.length), issue.original);
  const profile = { dialect: 'en-GB', dictionary: ['Teh'] };
  const british = await reviewText('Teh colour and color.', profile);
  assert(!british.issues.some(issue => ['Teh', 'colour'].includes(issue.original)));
  assert(british.issues.some(issue => issue.original === 'color' && issue.alternatives.includes('colour')));
});

test('a suggestion can target the second occurrence and rejects a stale selection', async () => {
  const value = 'Example text. Example text.';
  assert.deepEqual(literalOccurrence(value, 'Example', 14), { position: 1, count: 2 });
  assert.equal(literalOccurrence(value, 'Example', 9), null);
  assert.deepEqual(sentenceAt(value, 18), { original: 'Example text.', start: 14 });
  const input = { value, selectionStart: 14, selectionEnd: 21 };
  const preview = previewDocument(input);
  const selected = await preview.read('selection');
  input.selectionStart = 0;
  input.selectionEnd = 7;
  await assert.rejects(preview.replace(selected, { start: 0, original: 'Example' }, 'Different'), /selection changed/);
  assert.equal(input.value, value);
});

test('AI review ignores invented, ambiguous and overlapping source edits', () => {
  const issue = original => ({ original, replacement: 'new', category: 'Clarity', message: 'Suggestion' });
  const result = reviewResult('The draft needs work. The draft has two sections.', JSON.stringify({ tone: 'Direct', summary: '',
    issues: [...['an invented quote', 'The draft', 'needs work', 'work.'].map(issue), { ...issue('two sections'), message: ' ' }] }));
  assert.equal(result.issues.length, 1);
  assert.equal(result.issues[0].start, 10);
});

test('APA, MLA and both Chicago modes render citations and reference entries', () => {
  assert.match(formatCitations('apa', [book], 0, '22').inText, /Smith, 2024, p\. 22/);
  assert.match(formatCitations('mla', [book], 0, '22').inText, /Smith 22/);
  assert.match(formatCitations('chicago', [book], 0, '22').inText, /Smith 2024, 22/);
  const notes = formatCitations('chicago-notes', [book], 0, '22');
  assert.equal(notes.note, true);
  assert.match(notes.inText, /Jane Smith/);
  assert.match(notes.inText, /22/);
  assert.match(notes.references[0], /Example Press/);
  const sorted = formatCitations('apa', [book, { ...book, author: [{ family: 'Adams', given: 'Avery' }] }], 0);
  assert.match(sorted.references[0], /Adams/);
  assert.match(sorted.references[1], /Smith/);
});

test('local overlap counts a passage only once when more than one source matches', () => {
  const phrase = 'The research team reviewed all of the initial survey responses';
  const result = compareSources(`${phrase}. The final report is forthcoming.`, [
    { name: 'A', text: phrase.toUpperCase() }, { name: 'B', text: `${phrase}. Extra source context.` }
  ]);
  assert.equal(result.results.length, 2);
  assert.equal(result.matchedWords, 10);
  assert.equal(result.results[0].passages[0], phrase);
});

test('quota reserves concurrent slots and only charges successful responses', () => {
  const store = openStore(':memory:', 1);
  try {
    const id = store.reserve();
    assert.throws(() => store.reserve(), /reserved/);
    assert.equal(store.usage().used, 0);
    store.settle(id, false);
    store.settle(store.reserve(), true);
    assert.equal(store.usage().used, 1);
    assert.throws(() => store.reserve(), /allowance/);
  } finally { store.close(); }
});

test('local API validates origins, counts AI generations and verifies Copyleaks callbacks', async t => {
  const config = { http: true, ollamaModel: 'local-fixture', openai: { apiKey: 'test', model: 'test' },
    copyleaks: { email: 'test@example.org', apiKey: 'test', webhookOrigin: 'https://hooks.example.org', sandbox: true } };
  const store = openStore(':memory:', 1);
  const handlers = createHandlers(config, store);
  const server = createServer(handlers.main).listen(0, '127.0.0.1');
  const hook = createServer(handlers.hook).listen(0, '127.0.0.1');
  await Promise.all([once(server, 'listening'), once(hook, 'listening')]);
  t.after(async () => {
    await Promise.all([new Promise(resolve => server.close(resolve)), new Promise(resolve => hook.close(resolve))]);
    store.close();
  });
  config.port = server.address().port;
  const base = `http://127.0.0.1:${config.port}`;
  const originalFetch = globalThis.fetch;
  let failAi = true;
  let submission;
  t.mock.method(globalThis, 'fetch', async (uri, options) => {
    const url = new URL(uri);
    if (url.origin === 'http://127.0.0.1:11434') {
      const request = JSON.parse(options.body);
      assert.equal(request.model, 'local-fixture');
      assert.equal(request.stream, false);
      if (!request.format) {
        if (failAi) return new Response(null, { status: 500 });
        return Response.json({ message: { content: 'A locally tested draft.' } });
      }
      if (request.format.properties.options) {
        const { passage, profile } = JSON.parse(request.messages[1].content);
        assert.equal(passage, 'We organized the results.');
        assert.equal(profile.english, 'en-GB');
        return Response.json({ message: { content: JSON.stringify({ options: ['我们整理了结果。'] }) } });
      }
      assert(request.format.properties.issues);
      const { document } = JSON.parse(request.messages[1].content);
      return Response.json({ message: { content: JSON.stringify({ summary: '', issues: [
        { original: document, replacement: document.replace('by means of', 'using'), category: 'Clarity', message: 'Name the method directly.' }
      ] }) } });
    }
    if (url.hostname === 'api.openai.com') {
      assert.equal(JSON.parse(options.body).store, false);
      if (failAi) return new Response(null, { status: 500 });
      return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'A locally tested draft.' }] }] });
    }
    if (url.hostname === 'id.copyleaks.com') return Response.json({ access_token: 'test' });
    if (url.pathname.includes('/submit/file/')) {
      submission = JSON.parse(options.body);
      assert.equal(submission.properties.indexing.copyleaksDb, false);
      return new Response(null, { status: 201 });
    }
    if (url.pathname.includes('/writer-detector/')) return Response.json({ summary: { ai: 0.25 }, results: [] });
    return originalFetch(uri, options);
  });
  const headers = { 'X-Isogrammer': '1', 'Content-Type': 'application/json' };
  const get = path => originalFetch(`${base}/api/${path}`, { headers });
  const post = (path, data, extra = {}) => originalFetch(`${base}/api/${path}`, {
    method: 'POST', headers: { ...headers, ...extra }, body: JSON.stringify(data)
  });
  assert.equal((await originalFetch(`${base}/api/status`)).status, 403);
  assert.equal((await originalFetch(`${base}/api/version`)).status, 403);
  const release = await get('version');
  assert.equal(release.headers.get('cache-control'), 'no-store');
  const { version, revision } = await release.json();
  assert.match(revision, /^[a-f0-9]{16}$/);
  const info = await (await get('status')).json();
  assert.equal(info.version, version);
  assert.equal(info.revision, revision);
  assert.deepEqual(await (await get('version')).json(), { version, revision });
  assert.equal((await post('version', {})).status, 404);
  for (const path of ['/', '/index.html']) {
    const page = await originalFetch(base + path);
    const source = await page.text();
    assert.equal(page.headers.get('cache-control'), 'no-store');
    assert.ok(source.includes(`name="isogrammer-version" content="${version}"`));
    assert.ok(source.includes(`name="isogrammer-revision" content="${revision}"`));
  }
  assert.equal((await originalFetch(base + '/updates.js')).status, 200);
  assert.equal((await post('review', { text: 'Test' }, { Origin: 'https://example.org' })).status, 403);
  const manuscript = 'CO₂ permeance was measured by means of the same apparatus at 30 °C.';
  const modelReview = await (await post('academic-review', { text: manuscript, mode: 'rewrite', enhanced: true })).json();
  assert.equal(modelReview.issues[0].source, 'Ollama');
  assert.equal(modelReview.issues[0].replacement, 'CO₂ permeance was measured using the same apparatus at 30 °C.');
  const translation = await (await post('passage-edit', { text: 'We organized the results.', mode: 'en-zh', preferences: { dialect: 'en-GB' } })).json();
  assert.deepEqual(translation, { options: ['我们整理了结果。'], requested: 1 });
  const local = await (await post('generate', { action: 'translate', text: '选择性' })).json();
  assert.equal(local.text, 'selectivity');
  assert.equal(local.usage.used, 0);
  assert.equal((await post('generate', { action: 'translate', text: '42%' })).status, 400);
  const papers = await (await post('academic-corpus', { kind: 'paper', journal: 'Joule', offset: 12 })).json();
  assert.equal(papers.total, 24);
  assert.equal(papers.entries.length, 12);
  assert(papers.entries.every(entry => entry.sources[0].journal === 'Joule'));
  const prompt = { action: 'draft', prompt: 'Write a sample introduction' };
  assert.equal((await post('generate', prompt)).status, 502);
  assert.equal((await (await get('status')).json()).usage.used, 0);
  failAi = false;
  assert.equal((await (await post('generate', prompt)).json()).usage.used, 1);
  assert.equal((await post('generate', prompt)).status, 429);
  const document = 'This is sample text about a research report. '.repeat(8);
  assert.equal((await (await post('ai-detection', { text: document })).json()).aiShare, 0.25);
  const { id, status } = await (await post('plagiarism', { text: document, crossCheck: true })).json();
  assert.equal(status, 'pending');
  assert.equal(submission.properties.references.crossCheck, true);
  const callback = `http://127.0.0.1:${hook.address().port}/hooks/copyleaks/${id}/completed`;
  const summary = { scannedDocument: { scanId: id }, results: { score: { aggregatedScore: 21 }, internet: [
    { title: 'Sample source', url: 'https://example.org/', matchedWords: 42 }
  ] }, referencesValidation: { citationsCrossCheck: { summary: { citations: { notMatched: 2, needsReview: 1 }, references: { notCited: 3 } } } } };
  const sendHook = secret => originalFetch(callback, { method: 'POST', body: JSON.stringify(summary),
    headers: { 'Content-Type': 'application/json', 'X-Isogrammer-Hook': secret } });
  assert.equal((await sendHook('0'.repeat(64))).status, 404);
  const [[, secret]] = submission.properties.webhooks.statusHeaders;
  assert.equal((await sendHook(secret)).status, 204);
  const scan = await (await get(`plagiarism/${id}`)).json();
  assert.equal(scan.sandbox, true);
  assert.equal(scan.status, 'completed');
  assert.equal(scan.report.results[0].matchedWords, 42);
  assert.deepEqual(scan.report.citations, { unmatched: 2, unused: 3, needsReview: 1 });
});
