import { readFileSync } from 'node:fs';
import CSL from 'citeproc';
import { RequestError, requireText, upstream } from './errors.js';

const styles = {
  apa: 'apa', mla: 'modern-language-association', chicago: 'chicago-author-date', 'chicago-notes': 'chicago-notes-bibliography'
};
const fromFile = name => readFileSync(new URL(`./csl/${name}`, import.meta.url), 'utf8');
const locale = fromFile('locales-en-US.xml');
const templates = Object.fromEntries(Object.entries(styles).map(([key, file]) => [key, fromFile(`${file}.csl`)]));

function safeUrl(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}

const types = new Set(['article-journal', 'book', 'chapter', 'webpage', 'paper-conference', 'report', 'thesis', 'article-newspaper', 'article-magazine', 'dataset']);
const fields = ['container-title', 'publisher', 'publisher-place', 'edition', 'volume', 'issue', 'page', 'DOI', 'ISBN', 'language'];

function validateItem(item, index) {
  const type = types.has(item?.type) ? item.type : 'webpage';
  const record = { type, id: `source-${index}`, title: requireText(item?.title, 'Source title', 2000).trim() };
  for (const field of fields) {
    if (item[field]) record[field] = requireText(item[field], field, 1000).trim();
  }
  if (item.URL) {
    record.URL = safeUrl(requireText(item.URL, 'Source URL', 2000));
    if (!record.URL) throw new RequestError(400, 'Enter an HTTP or HTTPS source URL.');
  }
  for (const field of ['author', 'editor']) {
    if (!Array.isArray(item[field])) continue;
    record[field] = item[field].slice(0, 100).map(person => person?.literal
      ? { literal: requireText(person.literal, 'Organization', 200).trim() }
      : { family: requireText(person?.family, 'Family name', 200).trim(), given: requireText(person?.given ?? '', 'Given names', 200, true).trim() });
  }
  for (const field of ['issued', 'accessed']) {
    const date = item[field]?.['date-parts']?.[0];
    if (Array.isArray(date) && date.length >= 1 && date.length <= 3 &&
        date.every(Number.isInteger) && date[0] >= 1 && date[0] <= 9999 &&
        (date.length < 2 || date[1] >= 1 && date[1] <= 12) &&
        (date.length < 3 || date[2] >= 1 && date[2] <= 31)) record[field] = { 'date-parts': [date] };
  }
  return record;
}

function crossrefItem(item) {
  const type = { 'journal-article': 'article-journal', book: 'book', monograph: 'book', 'book-chapter': 'chapter',
    'proceedings-article': 'paper-conference', report: 'report', dissertation: 'thesis', dataset: 'dataset' }[item.type] ?? 'webpage';
  const names = people => (people ?? []).slice(0, 100).flatMap(person => {
    if (person.name) return [{ literal: person.name }];
    if (person.family) return [{ family: person.family, given: person.given ?? '' }];
    return person.given ? [{ literal: person.given }] : [];
  });
  return { type, title: item.title?.[0], author: names(item.author), editor: names(item.editor),
    issued: item.published ?? item.issued, 'container-title': item['container-title']?.[0],
    publisher: item.publisher, 'publisher-place': item['publisher-location'], volume: item.volume,
    issue: item.issue, page: item.page ?? item['article-number'], DOI: item.DOI, ISBN: item.ISBN?.[0], URL: safeUrl(item.URL) };
}

export async function lookupCitation(rawQuery, email) {
  const query = requireText(rawQuery, 'DOI or search query', 500).trim();
  const url = new URL('https://api.crossref.org/works');
  let doi = query.replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, '');
  if (doi !== query || /^10\.\d{4,9}(?:\/|%2f)/i.test(doi)) {
    try { doi = decodeURIComponent(doi); }
    catch { throw new RequestError(400, 'Enter a valid DOI or publication title.'); }
  }
  const byDoi = /^10\.\d{4,9}\/\S+$/i.test(doi);
  if (byDoi) url.pathname += `/${encodeURIComponent(doi)}`;
  else {
    url.searchParams.set('query.bibliographic', query);
    url.searchParams.set('rows', '5');
  }
  if (email) url.searchParams.set('mailto', email);
  const response = await upstream(url, { headers: { Accept: 'application/json', 'User-Agent': 'Isogrammer/0.1' } }, 'Crossref');
  if (response.status === 404) throw new RequestError(404, 'Crossref could not find this DOI. You can enter the source manually.');
  if (!response.ok) throw new RequestError(502, 'Crossref could not look up this source.');
  const { message } = await response.json();
  return (byDoi ? [message] : message.items).map(crossrefItem).filter(item => item.title);
}

export function formatCitations(style, input, activeIndex, locator = '') {
  if (!Object.hasOwn(templates, style) || !Array.isArray(input) || !input.length || input.length > 100) {
    throw new RequestError(400, 'Choose a citation style and provide between 1 and 100 sources.');
  }
  if (!Number.isInteger(activeIndex) || activeIndex < 0 || activeIndex >= input.length) {
    throw new RequestError(400, 'Choose a source to cite.');
  }
  locator = requireText(locator, 'Page locator', 50, true).trim();
  const items = input.map(validateItem);
  const byId = Object.fromEntries(items.map(item => [item.id, item]));
  const engine = new CSL.Engine({ retrieveLocale: () => locale, retrieveItem: id => byId[id] }, templates[style], 'en-US', true);
  engine.setOutputFormat('html');
  engine.updateItems(items.map(item => item.id));
  const citation = { id: items[activeIndex].id };
  if (locator) Object.assign(citation, { locator, label: 'page' });
  const inText = engine.makeCitationCluster([citation]);
  const bibliography = engine.makeBibliography();
  return { inText, references: bibliography?.[1] ?? [], note: style === 'chicago-notes' };
}
