import { createServer as httpServer } from 'node:http';
import { createServer as httpsServer } from 'node:https';
import { mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { RequestError, requireText } from './errors.js';
import { reviewText, styleRuleIssues } from './review.js';
import { createOpenAI, generatePayload, respondWithOllama, reviewPayload, reviewResult, rewritePayload } from './ai.js';
import { formatCitations, lookupCitation } from './citations.js';
import { createOriginality } from './originality.js';
import { openStore } from './store.js';
import { createRelease } from './release.js';
import { pdfAsset, pdfPolicy } from './pdf-assets.js';
import { compareChemistry } from './chem-compare.js';
import { desktopAction, extensionOrigin } from './desktop.js';
import { openAcademicCorpus } from './academic-corpus.js';
import { academicModes, academicPayload, academicReview, checkedAcademicResult } from './academic-review.js';
import { editPassage } from './passage-edit.js';
import { translateDocument } from './translate.js';
import { dictionaryTranslation, isTranslation, translationDirection } from '../public/translation.js';
import { reviewSentenceBatch } from './sentence-review.js';
import { words } from '../public/analysis.js';

const maxDocument = 60000;
const maxAiText = 16000;
const staticFiles = new Map([
  ['/pdf', 'pdf.html'], ['/pdf.html', 'pdf.html'], ['/pdf.css', 'pdf.css'], ['/pdf.js', 'pdf.js'],
  ['/pdf-text.js', 'pdf-text.js'], ['/pdf-ocr.js', 'pdf-ocr.js'],
  ['/', 'index.html'], ['/index.html', 'index.html'], ['/commands.html', 'commands.html'], ['/help.html', 'help.html'],
  ['/styles.css', 'styles.css'], ['/app.js', 'app.js'], ['/analysis.js', 'analysis.js'], ['/document.js', 'document.js'],
  ['/word-annotations.js', 'word-annotations.js'], ['/selection-tools.js', 'selection-tools.js'], ['/sentence-review.js', 'sentence-review.js'],
  ['/citations-ui.js', 'citations-ui.js'], ['/ui.js', 'ui.js'], ['/office-init.js', 'office-init.js'], ['/review-diff.js', 'review-diff.js'],
  ['/manuscript-checks.js', 'manuscript-checks.js'], ['/manuscript-engine.js', 'manuscript-engine.js'],
  ['/referee.js', 'referee.js'],
  ['/manuscript.html', 'manuscript.html'], ['/manuscript.js', 'manuscript.js'], ['/manuscript.css', 'manuscript.css'],
  ['/tense-check.js', 'tense-check.js'],
  ['/translation.js', 'translation.js'], ['/translation-terms.js', 'translation-terms.js'],
  ['/updates.js', 'updates.js'],
  ['/passage-context.js', 'passage-context.js'], ['/edit-intelligence.js', 'edit-intelligence.js'],
  ['/scientific-relations.js', 'scientific-relations.js'], ['/edit-preferences.js', 'edit-preferences.js'],
  ...[16, 32, 80].map(size => [`/assets/icon-${size}.png`, `assets/icon-${size}.png`])
]);
const contentTypes = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', png: 'image/png' };
const officeCdn = 'https://officeapis.public.onecdn.static.microsoft https://appsforoffice.microsoft.com';
const policy = `default-src 'self'; script-src 'self' ${officeCdn}; style-src 'self' 'unsafe-inline'; connect-src 'self' ${officeCdn}; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'`;

function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

async function body(request, maxBytes = 1024 * 1024) {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) {
    throw new RequestError(415, 'Use application/json.');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > maxBytes) {
      request.resume();
      throw new RequestError(413, 'The request is too large.');
    }
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    return data;
  } catch {
    throw new RequestError(400, 'Enter a valid JSON object.');
  }
}

function preferences(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RequestError(400, 'Enter valid writing preferences.');
  const read = (key, max) => requireText(value[key] ?? '', key, max, true).trim();
  return { dialect: value.dialect === 'en-GB' ? 'en-GB' : 'en-US', tone: read('tone', 100), audience: read('audience', 200),
    style: read('style', 2000), styleRules: read('styleRules', 5000), dictionary: Array.isArray(value.dictionary) ? value.dictionary.slice(0, 300)
      .map(word => requireText(word, 'Dictionary entry', 80).trim()) : [] };
}

function conversation(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(-8).filter(turn => ['user', 'assistant'].includes(turn?.role) && typeof turn.content === 'string')
    .map(turn => ({ role: turn.role, content: turn.content.slice(0, 1200) }));
}

function handleErrors(handler) {
  return async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    try { await handler(request, response); }
    catch (error) {
      if (response.destroyed || response.headersSent) return;
      if (error instanceof RequestError) return json(response, error.status, { error: error.message });
      console.error('Isogrammer request failed:', error?.name ?? 'Error');
      json(response, 500, { error: 'Isogrammer could not complete this request.' });
    }
  };
}

export function createHandlers(config, store, corpus = openAcademicCorpus()) {
  const release = createRelease(staticFiles.values(), config.http);
  const openai = createOpenAI(config.openai);
  const respond = config.ollamaModel ? (payload, options) => respondWithOllama(config.ollamaModel, payload, options) : openai;
  const originality = createOriginality(config.copyleaks, store);
  const academicProvider = config.ollamaModel ? 'Ollama' : config.openai.apiKey ? 'OpenAI' : null;
  function passageModels(response, translating, quick) {
    const controller = new AbortController();
    const { signal } = controller;
    response.once('close', () => controller.abort());
    const fastModel = translating ? config.ollamaTranslationModel || config.ollamaFastModel : config.ollamaFastModel;
    const fastSignal = fastModel && (translating || quick) ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : null;
    return { signal, respond: academicProvider ? payload => respond(payload, { signal }) : null,
      fastRespond: fastSignal ? payload => respondWithOllama(fastModel, payload, { signal: fastSignal, fast: true }) : null };
  }
  const technicalWords = [...new Set(['Fig', 'Figs', 'Eq', 'Eqs', 'wt', ...corpus.termNames.flatMap(term => words(term).map(word => word.text))])];

  const main = handleErrors(async (request, response) => {
    const host = request.headers.host;
    if (![`localhost:${config.port}`, `127.0.0.1:${config.port}`].includes(host)) throw new RequestError(403, 'Use localhost to open Isogrammer.');
    const origin = `${config.http ? 'http' : 'https'}://${host}`;
    const { pathname } = new URL(request.url, origin);
    const method = request.method;
    if (!pathname.startsWith('/api/')) {
      if (method === 'GET' && pathname.startsWith('/pdf-lib/') && await pdfAsset(pathname, response)) return;
      const file = staticFiles.get(pathname);
      if (method !== 'GET' || !file) throw new RequestError(404, 'Not found.');
      response.writeHead(200, { 'Content-Type': contentTypes[file.split('.').at(-1)], 'Content-Security-Policy': file === 'pdf.html' ? pdfPolicy : policy });
      return response.end(release.asset(file));
    }
    const extension = pathname === '/api/desktop' && request.headers.origin === extensionOrigin;
    if (request.headers['x-isogrammer'] !== '1' || (request.headers.origin && request.headers.origin !== origin && !extension)) {
      throw new RequestError(403, 'Only the local Isogrammer app can use this API.');
    }
    if (method === 'GET' && pathname === '/api/version') return json(response, 200, release.info());
    if (method === 'GET' && pathname === '/api/status') {
      return json(response, 200, { ...release.info(), ai: Boolean(academicProvider), detection: originality.detectionAvailable,
        plagiarism: originality.plagiarismAvailable, sandbox: originality.sandbox, languageTool: Boolean(config.languageTool),
        academicProvider, localModel:config.ollamaModel || undefined, corpus: corpus.counts, usage: store.usage() });
    }
    const scan = pathname.match(/^\/api\/plagiarism\/([a-f0-9-]{36})$/);
    if (scan && method === 'GET') return json(response, 200, originality.status(scan[1]));
    if (method !== 'POST') throw new RequestError(404, 'Not found.');
    const data = await body(request);
    if ((['/api/passage-edit', '/api/sentence-review'].includes(pathname) || (pathname === '/api/generate' && data.action === 'translate')) &&
        Object.hasOwn(data, 'expectedProvider') && data.expectedProvider !== academicProvider) {
      throw new RequestError(409, 'The model provider changed. Reopen the pane before continuing.');
    }

    switch (pathname) {
      case '/api/chem-compare': {
        const cancel=new AbortController();
        response.once('close',()=>cancel.abort());
        const result=await compareChemistry(data,corpus.termNames,cancel.signal);
        if(!response.destroyed)return json(response,200,result);
        return;
      }
      case '/api/desktop': {
        const models = academicProvider === 'Ollama' ? passageModels(response, data.action === 'translate', true) : {};
        const result = await desktopAction(data, models, technicalWords, corpus);
        if (!response.destroyed) return json(response, 200, { ...result, ...release.info() });
        return;
      }
      case '/api/review': {
        const text = requireText(data.text, 'Document', maxDocument);
        const profile = preferences(data.preferences);
        return json(response, 200, await reviewText(text, { ...profile, dictionary: [...profile.dictionary, ...technicalWords] },
          data.basicOnly ? '' : config.languageTool,
          data.fullDocument === true ? Infinity : 150));
      }
      case '/api/academic-corpus': {
        const query = requireText(data.query ?? '', 'Search words', 100, true).trim();
        const section = data.section === 'auto' || typeof data.section !== 'string' ? '' : data.section;
        if (data.passage !== undefined) {
          const passage = requireText(data.passage,'Passage',4000);
          return json(response,200,{...corpus.recommend(passage,section),counts:corpus.counts});
        }
        const kind = ['term', 'pattern', 'paper'].includes(data.kind) ? data.kind : '';
        const journal = corpus.counts.journals.includes(data.journal) ? data.journal : '';
        const start = Number.isInteger(data.offset) && data.offset >= 0 ? data.offset : 0;
        const results = corpus.find(query, section, kind, journal);
        return json(response, 200, { entries: results.slice(start, start + 12), total: results.length, counts: corpus.counts });
      }
      case '/api/citation-finder':
        return json(response, 200, { papers: corpus.relatedPapers(requireText(data.text, 'Selected text', 16000)) });
      case '/api/academic-review': {
        const { mode, section } = data;
        if (typeof mode !== 'string' || !Object.hasOwn(academicModes, mode)) throw new RequestError(400, 'Choose an academic editing mode.');
        const text = requireText(data.text, 'Document', data.enhanced ? maxAiText : maxDocument);
        const profile = preferences(data.preferences);
        const issueLimit = data.fullDocument === true ? Infinity : 150;
        const result = academicReview(text, mode, section, corpus, profile.dictionary, issueLimit);
        if (mode === 'terminology' || (mode === 'academic' && data.enhanced)) {
          result.issues.push(...styleRuleIssues(text, profile.styleRules, data.fullDocument === true ? Infinity : 100));
        }
        if (data.enhanced) {
          if (!academicProvider) throw new RequestError(503, 'Configure a local Ollama model or an OpenAI API key to enable model review.');
          const payload = academicPayload(text, mode, section, profile, corpus);
          const output = await respond(payload);
          const suggestions = checkedAcademicResult(text, mode, output, corpus, profile.dictionary, academicProvider);
          const relevant = result.issues.filter(issue => !suggestions.issues.some(item =>
            issue.start < item.start + item.original.length && item.start < issue.start + issue.original.length));
          return json(response, 200, { ...result, ...suggestions, issues: [...suggestions.issues, ...relevant].sort((a, b) => a.start - b.start) });
        }
        if (mode === 'academic') {
          const proofreading = await reviewText(text, { ...profile, dictionary: [...profile.dictionary, ...technicalWords] }, '', issueLimit);
          const existing = new Set(result.issues.map(issue => JSON.stringify([issue.start, issue.original, issue.replacement])));
          result.issues = [...result.issues, ...proofreading.issues.filter(issue =>
            !existing.has(JSON.stringify([issue.start, issue.original, issue.replacement])))].sort((a, b) => a.start - b.start).slice(0, issueLimit);
        }
        return json(response, 200, { ...result, issues: result.issues.sort((a, b) => a.start - b.start).slice(0, issueLimit) });
      }
      case '/api/sentence-review': {
        if (!academicProvider) throw new RequestError(503, 'Configure Ollama or OpenAI to review sentences with a model.');
        const text = requireText(data.text, 'Sentence batch', 4500);
        const cancel = new AbortController();
        response.once('close', () => cancel.abort());
        const result = await reviewSentenceBatch({ text, mode: data.mode, section: data.section, signal: cancel.signal,
          reviewer:data.reviewer===true && academicProvider==='Ollama',
          context: academicProvider === 'Ollama' || data.allowCloudContext === true ? data.context : undefined,
          preferences: preferences(data.preferences), corpus, provider: academicProvider,
          respond: payload => respond(payload, { signal: cancel.signal }) });
        if (!cancel.signal.aborted) return json(response, 200, result);
        return;
      }
      case '/api/ai-review': {
        const text = requireText(data.text, 'Document', maxAiText);
        const output = await respond(reviewPayload(text, preferences(data.preferences)));
        return json(response, 200, reviewResult(text, output, academicProvider ?? 'OpenAI'));
      }
      case '/api/rewrite': {
        const text = requireText(data.text, 'Passage', 8000);
        const direction = requireText(data.direction, 'Rewrite direction', 100);
        return json(response, 200, { text: await respond(rewritePayload(text, direction, preferences(data.preferences))) });
      }
      case '/api/passage-edit': {
        const text = requireText(data.text, 'Selected text', 4000);
        const translating = isTranslation(data.mode);
        if (data.automaticTranslation === true && (!translating || academicProvider !== 'Ollama')) {
          throw new RequestError(403, 'Automatic translation runs locally only.');
        }
        const models = passageModels(response, translating, data.quick === true && data.mode !== 'academic');
        const result = await editPassage({ text, mode: data.mode, count: data.count, preferences: preferences(data.preferences),
          depth: data.depth, context: academicProvider === 'Ollama' || data.allowCloudContext === true ? data.context : undefined,
          corpus, refinement: data.refinement, previous: data.previous, learned: data.learned,
          terms: corpus.termNames, rules: corpus.rules, ...models, quick: data.quick === true, reportRoute: translating && data.reportRoute === true });
        if (!models.signal.aborted) return json(response, 200, result);
        return;
      }
      case '/api/generate': {
        const action = data.action;
        const text = requireText(data.text ?? '', 'Document context', maxAiText, true);
        const prompt = requireText(data.prompt ?? '', 'Writing instructions', 4000, true).trim();
        if (['continue', 'summarize', 'translate', 'critique', 'rubric', 'reader', 'evidence'].includes(action) && !text.trim()) {
          throw new RequestError(400, 'Include document text to use this writing tool.');
        }
        if (['draft', 'outline', 'brainstorm', 'email', 'rubric', 'resume', 'chat'].includes(action) && !prompt) {
          throw new RequestError(400, 'Add instructions for this writing tool.');
        }
        const profile = preferences(data.preferences);
        const translating = action === 'translate';
        if (translating) {
          const local = dictionaryTranslation(text, translationDirection(text), profile.dialect);
          if (local) return json(response, 200, { text: local, usage: store.usage() });
        }
        const payload = translating ? null : generatePayload(action, text, prompt, profile, action === 'chat' ? conversation(data.conversation) : []);
        if (!academicProvider) throw new RequestError(503, 'Configure a local Ollama model or OpenAI and restart Isogrammer.');
        const id = store.reserve();
        try {
          const output = translating ? await translateDocument({ text, preferences: profile, ...passageModels(response, true) }) :
            await respond(payload);
          store.settle(id, true);
          return json(response, 200, { text: output, usage: store.usage() });
        } catch (error) {
          store.settle(id, false);
          throw error;
        }
      }
      case '/api/citations/lookup':
        return json(response, 200, { items: await lookupCitation(data.query, config.crossrefEmail) });
      case '/api/citations/format':
        return json(response, 200, formatCitations(data.style, data.items, data.activeIndex, data.locator));
      case '/api/ai-detection':
        return json(response, 200, await originality.detect(requireText(data.text, 'Document', maxDocument)));
      case '/api/plagiarism':
        return json(response, 202, await originality.submit(requireText(data.text, 'Document', maxDocument), data.crossCheck === true));
      default: throw new RequestError(404, 'Not found.');
    }
  });

  const hook = handleErrors(async (request, response) => {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    const match = pathname.match(/^\/hooks\/copyleaks\/([a-f0-9-]{36})\/(completed|error|creditschecked|indexed)$/);
    if (!match || request.method !== 'POST') throw new RequestError(404, 'Not found.');
    const [, id, status] = match;
    originality.verifyHook(id, request.headers['x-isogrammer-hook']);
    originality.handleHook(id, status, await body(request, 4 * 1024 * 1024));
    response.writeHead(204).end();
  });
  return { main, hook };
}

function configuredOrigin(value) {
  if (!value) return '';
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash || url.username || url.password ||
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('COPYLEAKS_WEBHOOK_ORIGIN must be a public HTTPS origin.');
  return url.origin;
}

function listen(server, port, label) {
  server.on('error', error => {
    console.error(`${label} could not start (${error.code ?? error.name}).`);
    process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => console.log(`${label} at localhost:${port}`));
}

function start() {
  try { process.loadEnvFile(); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const env = process.env;
  const http = process.argv.includes('--http');
  const port = http ? 3001 : 3000;
  const webhookOrigin = configuredOrigin(env.COPYLEAKS_WEBHOOK_ORIGIN);
  const limit = Number(env.GENERATION_LIMIT || 2000);
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('GENERATION_LIMIT must be a positive integer.');
  let server;
  const ollamaModel = env.OLLAMA_MODEL?.trim();
  const ollamaFastModel = env.OLLAMA_FAST_MODEL?.trim();
  const ollamaTranslationModel = env.OLLAMA_TRANSLATION_MODEL?.trim();
  if ([ollamaModel, ollamaFastModel, ollamaTranslationModel].some(model => model && /(?:[:.-]cloud(?:$|[:.-])|^https?:\/\/)/i.test(model))) {
    throw new Error('Ollama models must be local.');
  }
  const config = { http, port, ollamaModel, ollamaFastModel: ollamaModel ? ollamaFastModel : undefined,
    ollamaTranslationModel: ollamaModel ? ollamaTranslationModel : undefined,
    openai: { apiKey: env.OPENAI_API_KEY, model: env.OPENAI_MODEL || 'gpt-5-mini' },
    copyleaks: { email: env.COPYLEAKS_EMAIL, apiKey: env.COPYLEAKS_API_KEY, webhookOrigin, sandbox: env.COPYLEAKS_SANDBOX === 'true' },
    crossrefEmail: env.CROSSREF_EMAIL, languageTool: env.LANGUAGETOOL_CHECK_URL };
  if (!http) {
    const certDir = join(homedir(), '.office-addin-dev-certs');
    if (Boolean(env.ISOGRAMMER_TLS_KEY) !== Boolean(env.ISOGRAMMER_TLS_CERT)) {
      throw new Error('Set both ISOGRAMMER_TLS_KEY and ISOGRAMMER_TLS_CERT to use a custom localhost certificate.');
    }
    try {
      server = httpsServer({ key: readFileSync(env.ISOGRAMMER_TLS_KEY || join(certDir, 'localhost.key')),
        cert: readFileSync(env.ISOGRAMMER_TLS_CERT || join(certDir, 'localhost.crt')) });
    }
    catch (error) {
      if (error.code === 'ENOENT') throw new Error(env.ISOGRAMMER_TLS_KEY ? 'Check the configured localhost certificate and key paths.' :
        'Run npm run certs to set up the trusted localhost certificate, then start Isogrammer again.');
      throw error;
    }
  } else server = httpServer();
  const directory = join(process.cwd(), '.data');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const store = openStore(join(directory, 'isogrammer.sqlite'), limit);
  const corpus = openAcademicCorpus(join(directory, 'academic.sqlite'));
  const { main, hook } = createHandlers(config, store, corpus);
  server.on('request', main);
  listen(server, port, http ? 'Isogrammer HTTP preview' : 'Isogrammer HTTPS');
  if (webhookOrigin && !http) listen(httpServer(hook), 3002, 'Copyleaks callback listener');
  const warmModel = config.ollamaTranslationModel || config.ollamaFastModel;
  if (!http && warmModel) {
    void respondWithOllama(warmModel, { instructions: 'Reply Ready.', input: 'Ready?', max_output_tokens: 12 }, {
      signal: AbortSignal.timeout(15000), fast: true
    }).catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { start(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
