import { readFile, writeFile, rename } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';

const languages = JSON.parse(await readFile(new URL('../data/research-language.json', import.meta.url), 'utf8'));
const destination = new URL('../data/research-articles.json', import.meta.url);
const families = [
  ['Nature Portfolio', ['0028-0836', '2041-1723', '2948-1198', '2058-7546', '2520-1158'], /^Nature(?:$| Communications| Chemical Engineering| Energy| Catalysis)/],
  ['Energy & Environmental Science', ['1754-5706'], /^Energy\s*(?:&|and)\s*Environmental Science$/i],
  ['Joule', ['2542-4351'], /^Joule$/i],
  ['Science family', ['0036-8075', '2375-2548'], /^Science(?: Advances)?$/i],
  ['AIChE Journal', ['1547-5905'], /^AIChE Journal$/i]
];
const topics = [
  ['Separations', 'membrane separations solvent permeance gas separation adsorption mass transfer', /separat|permeat|membrane|adsor|distill|extraction|capture/],
  ['Transport and kinetics', 'mass transport reaction kinetics mathematical model catalytic reactor diffusion', /transport|diffu|kinetic|cataly|reaction|reactor|transfer/],
  ['Process design', 'process design flowsheet chemical process simulation optimization energy systems', /process|production|plant|pathway|system|optimization|optimisation/],
  ['Engineering assessment', 'techno-economic analysis life cycle assessment energy process chemistry chemical manufacturing', /techno.?economic|life.?cycle|cost|economic|emissions|decarboniz|decarbonis|energy/],
  ['Mathematical modelling', 'numerical model simulation transport chemical process systems', /model|simulat|optimization|optimisation|predict|algorithm|estimat|sensitivity|uncertainty/],
  ['Mathematical modelling', 'surrogate model machine learning parameter estimation chemical process membrane', /model|simulat|optimization|optimisation|predict|algorithm|estimat|sensitivity|uncertainty/],
  ['Electrochemical engineering', 'electrochemical reactor carbon dioxide hydrogen production electrolyzer transport model process', /electrochemi|electroly|fuel cell|hydrogen|carbon dioxide|electrocataly/]
];

const entity = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function plain(value = '') {
  return value.replace(/<\/?(?:jats:)?(?:sub|sup|italic|bold|i|b)>/gi, '').replace(/<[^>]*>/g, ' ').replace(/&(#(?:x[\da-f]+|\d+)|[a-z]+);/gi, (full, token) => {
    if (token[0] !== '#') return entity[token.toLowerCase()] ?? full;
    const number = token[1].toLowerCase() === 'x' ? Number.parseInt(token.slice(2), 16) : Number(token.slice(1));
    return number <= 0x10ffff ? String.fromCodePoint(number) : full;
  }).replace(/\s+/g, ' ').trim().normalize('NFC');
}

const compiled = languages.terms.map(({ label, match }) => [label, new RegExp(`(?<![\\p{L}\\p{N}])(?:${match})(?![\\p{L}\\p{N}])`, 'iu')]);
const editorials = /^(?:correction|author correction|publisher correction|erratum|retraction|expression of concern|editorial|news & views|front cover|inside front cover|back cover|cover picture|first word)\b|\bcorrection to:/i;
const scope = /membrane|separat|adsor|distill|permeat|solvent|cataly|mass transfer|transport|reactor|electroly|hydrogen|chemical|carbon captur|energy|process|simulation|optim[izs]|battery|batteries|fuel|emissions/i;
const nonEngineering = /\b(?:glioblastoma|cancer|tumou?r|clinical|viral infection|virus|ribonucleotide|immunotherap|neuroscien|epidemiol|martian|farming robots?|acoustic tweezing|patient|adverse drug|brain|antibod|vaccin)/i;
const engineeringContext = /chemic|reaction|catal[yi]|electro|process|fuel|hydrogen|power|batter|membrane|polymer|adsor|separat|diffus|flow|fluid|transport|solvent|carbon|materials?/i;
const attribution = 'Crossref REST API';
const endDate = '2026-12-03';
const perFamily = 24;

async function query(issns, keywords) {
  const url = new URL('https://api.crossref.org/works');
  url.searchParams.set('filter', ['type:journal-article', 'from-pub-date:2018-01-01', `until-pub-date:${endDate}`, ...issns.map(issn => `issn:${issn}`)].join(','));
  url.searchParams.set('query.bibliographic', keywords);
  url.searchParams.set('rows', '30');
  url.searchParams.set('select', 'DOI,title,container-title,published,author,abstract,ISSN,update-to');
  if (process.env.CROSSREF_EMAIL) url.searchParams.set('mailto', process.env.CROSSREF_EMAIL);
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(25000), headers: { 'User-Agent': 'Isogrammer-Corpus/0.2 (personal academic writing corpus)' } });
      if (response.ok) return (await response.json()).message.items;
      if (response.status !== 429 && response.status < 500) throw new Error(`Crossref rejected the query (${response.status}).`);
      if (attempt === 3) throw new Error(`Crossref returned ${response.status} after retries.`);
      const wait = Number(response.headers.get('Retry-After')) || 2 ** attempt;
      await pause(wait * 1000);
    } catch (error) {
      if (attempt === 3 || error.message.includes('rejected the query')) throw error;
      await pause(1200 * (attempt + 1));
    }
  }
}

function normalize(item, group, journalPattern, topic, topicPattern, index) {
  const title = plain(item.title?.[0]);
  const journal = plain(item['container-title']?.[0]);
  const doi = item.DOI?.toLowerCase();
  const year = item.published?.['date-parts']?.[0]?.[0];
  if (!doi || !year || !title || !journalPattern.test(journal ?? '') || editorials.test(title) || nonEngineering.test(title) || item['update-to']?.length) return null;
  const abstract = plain(item.abstract);
  const searchable = `${title} ${abstract}`;
  if (!topicPattern.test(searchable.toLowerCase()) || !scope.test(title) ||
      (topic === 'Mathematical modelling' && !engineeringContext.test(title))) return null;
  const titleTerms = compiled.filter(([, regex]) => regex.test(title)).map(([label]) => label);
  const abstractTerms = compiled.filter(([, regex]) => regex.test(abstract)).map(([label]) => label);
  const terms = [...new Set([...titleTerms, ...abstractTerms])];
  if (!terms.length) return null;
  const namedAuthors = (item.author ?? []).flatMap(person => person.family ? [person.family] : person.name ? [person.name] : []);
  const citation = namedAuthors.length ? `${namedAuthors[0]}${namedAuthors.length > 1 ? ' et al.' : ''} (${year})` : `${journal} (${year})`;
  const rank = (topicPattern.test(title.toLowerCase()) ? 7 : 0) + titleTerms.length * 2 + Math.min(abstractTerms.length, 5) + (abstract ? 2 : 0) + (30 - index) / 30;
  return { doi, title, journal, group, year, citation, terms, evidence: abstract ? 'title and available abstract' : 'title', topic, rank };
}

const records = [];
const seen = new Set();
const seenTitles = new Set();
const titleKey = record => record.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
for (const [group, issns, journalPattern] of families) {
  const batches = [];
  for (const [topic, keywords, pattern] of topics) {
    const works = await query(issns, keywords);
    batches.push(works.map((work, index) => normalize(work, group, journalPattern, topic, pattern, index)).filter(Boolean).sort((a, b) => b.rank - a.rank));
    await pause(300);
  }
  let count = 0;
  for (; count < perFamily && batches.some(batch => batch.length);) {
    for (const batch of batches) {
      if (count >= perFamily) break;
      while (batch.length && (seen.has(batch[0].doi) || seenTitles.has(titleKey(batch[0])))) batch.shift();
      if (!batch.length) continue;
      const { rank, ...record } = batch.shift();
      records.push(record);
      seen.add(record.doi);
      seenTitles.add(titleKey(record));
      count++;
    }
  }
  if (count !== perFamily) throw new Error(`${group} returned ${count} qualifying papers. The existing data was preserved.`);
  console.log(`${group}: ${count} papers, ${records.filter(record => record.group === group && record.evidence !== 'title').length} with abstracts`);
}

const temporary = new URL(`${destination.href}.pending`);
await writeFile(temporary, `${JSON.stringify({ attribution, lastSearch: endDate, studies: records }, null, 2)}\n`);
await rename(temporary, destination);
console.log(`${records.length} unique DOI records saved.`);
