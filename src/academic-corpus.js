import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { chemicalTerms, chemicalPatterns, languageIndex } from './chemical-library.js';

const seed = JSON.parse(readFileSync(new URL('../data/academic-corpus.json', import.meta.url), 'utf8'));
const research = JSON.parse(readFileSync(new URL('../data/research-articles.json', import.meta.url), 'utf8'));
const language = JSON.parse(readFileSync(new URL('../data/research-language.json', import.meta.url), 'utf8'));
const aliases = new Map(language.terms.map(term => [term.label, new RegExp(`(?<![\\p{L}\\p{N}])(?:${term.match})(?![\\p{L}\\p{N}])`, 'iu')]));

function buildResearchEntries() {
  const sources = new Map(Object.entries(seed.sources));
  const idsByDoi = new Map([...sources].map(([id, source]) => [source.doi.toLowerCase(), id]));
  const records = research.studies.map(study => {
    const id = idsByDoi.get(study.doi) ?? study.doi;
    sources.set(id, study);
    return { ...study, id };
  });
  const terms = new Map(seed.terms.map(term => [term[0], term]));
  const patterns = [...seed.patterns];
  function idsFor(labels) {
    const matches = records.filter(study => labels.some(label => study.terms.includes(label)));
    return [...new Map(matches.map(study => [study.group, study.id])).values()].slice(0, 5);
  }
  for (const { label, group, note, example } of language.terms) {
    const ids = idsFor([label]);
    if (terms.has(label)) {
      const [heading, originalGroup, originalNote, originalExample, originalIds] = terms.get(label);
      terms.set(label, [heading, originalGroup, originalNote, originalExample, [...new Set([...originalIds, ...ids])]]);
    } else terms.set(label, [label, group, note, example, ids]);
  }
  for (const { section, heading, terms: labels, example, note } of language.patterns) {
    const ids = idsFor(labels);
    patterns.push([section, heading, example, note, ids]);
  }
  // Project-authored guidance has no paper attribution. Paper metadata stays
  // limited to the indexed studies, including when a label happens to match.
  for (const {label,group,note,example} of chemicalTerms) {
    if(terms.has(label))throw new Error('Duplicate technical term: '+label);
    terms.set(label,[label,group,note,example,[]]);
  }
  for(const {section,heading,example,note} of chemicalPatterns) {
    patterns.push([section,heading,example,note,[]]);
  }
  return { sources, records, terms, patterns };
}

const researchEntries = buildResearchEntries();

function matchedTerms(text) {
  return new Set([...aliases].flatMap(([term, pattern]) => pattern.test(text) ? [term] : []));
}

export function openAcademicCorpus(path = ':memory:') {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS source (
      id TEXT PRIMARY KEY, doi TEXT NOT NULL, journal TEXT NOT NULL, citation TEXT NOT NULL, title TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS entry (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, heading TEXT NOT NULL, group_name TEXT NOT NULL,
      note TEXT NOT NULL, example TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS entry_source (
      entry_id TEXT NOT NULL REFERENCES entry(id), source_id TEXT NOT NULL REFERENCES source(id),
      PRIMARY KEY (entry_id, source_id)
    );
    CREATE TABLE IF NOT EXISTS edit_rule (
      id INTEGER PRIMARY KEY, mode TEXT NOT NULL, phrase TEXT NOT NULL, replacement TEXT NOT NULL,
      note TEXT NOT NULL, sections TEXT NOT NULL, following TEXT NOT NULL, first_use INTEGER NOT NULL
    );
  `);
  const insertSource = db.prepare('INSERT INTO source VALUES (?, ?, ?, ?, ?)');
  const insertEntry = db.prepare('INSERT INTO entry VALUES (?, ?, ?, ?, ?, ?)');
  const link = db.prepare('INSERT INTO entry_source VALUES (?, ?)');
  const insertRule = db.prepare('INSERT INTO edit_rule VALUES (?, ?, ?, ?, ?, ?, ?, ?)');

  db.exec('BEGIN IMMEDIATE');
  try {
    // This database is rebuilt from the checked-in corpus. Manuscripts are never stored here.
    db.exec('DELETE FROM entry_source; DELETE FROM entry; DELETE FROM source; DELETE FROM edit_rule;');
    for (const [id, source] of researchEntries.sources) insertSource.run(id, source.doi, source.journal, source.citation, source.title);
    for (const [heading, group, note, example, sources] of researchEntries.terms.values()) {
      const id = `term:${heading}`;
      insertEntry.run(id, 'term', heading, group, note, example);
      for (const source of sources) link.run(id, source);
    }
    for (const [section, intent, template, note, sources] of researchEntries.patterns) {
      const id = `pattern:${section}:${intent}`;
      insertEntry.run(id, 'pattern', intent, section, note, template);
      for (const source of sources) link.run(id, source);
    }
    for (const study of researchEntries.records) {
      const id = `paper:${study.doi}`;
      insertEntry.run(id, 'paper', study.title, study.group, `${study.journal} · ${study.year} · ${study.topic}. Indexed from ${study.evidence}.`, study.terms.join(' · '));
      link.run(id, study.id);
    }
    seed.rules.forEach((rule, index) => insertRule.run(index + 1, rule.mode, rule.from, rule.to, rule.note,
      JSON.stringify(rule.sections ?? []), rule.after ?? '', Number(Boolean(rule.first))));
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    db.close();
    throw error;
  }

  const citations = db.prepare(`
    SELECT doi, journal, citation, title FROM source JOIN entry_source ON source.id = source_id
    WHERE entry_id = ? ORDER BY source.rowid
  `);
  const entries = db.prepare('SELECT * FROM entry ORDER BY rowid').all();
  const rules = db.prepare('SELECT * FROM edit_rule ORDER BY id').all().map(rule => ({ ...rule, sections: JSON.parse(rule.sections) }));
  const terms = entries.filter(entry => entry.kind === 'term');
  const patterns = entries.filter(entry => entry.kind === 'pattern');
  const library = languageIndex(terms,patterns,language);
  const byRow = entry => ({ kind: entry.kind, heading: entry.heading, group: entry.group_name, note: entry.note,
    example: entry.example, ...library.details(entry), sources: citations.all(entry.id) });

  return {
    rules,
    termNames: terms.map(entry => entry.heading),
    protectedTerms: library.protectedTerms,
    recommend(text, section) {
      const {hits,examples}=library.recommendations(text,section);
      return { terms:hits.slice(0,16).map(({entry,surface})=>({...byRow(entry),surface})),
        patterns:examples.slice(0,6).map(byRow) };
    },
    counts: { terms: terms.length, patterns: patterns.length, rules: rules.length, sources: researchEntries.sources.size,
      papers: researchEntries.records.length, abstracts: researchEntries.records.filter(study => study.evidence !== 'title').length,
      journals: [...new Set(researchEntries.records.map(study => study.group))] },
    close: () => db.close(),
    find(query, section, kind, journal) {
      const filtered=entries.filter(entry => (!kind || entry.kind === kind) && (!journal || (entry.kind === 'paper' && entry.group_name === journal)) &&
        (!section || entry.kind !== 'pattern' || entry.group_name === section));
      return library.search(filtered,query).map(byRow);
    },
    relatedPapers(text) {
      const matched = matchedTerms(text);
      const frequencies = new Map([...matched].map(term => [term, researchEntries.records.filter(study => study.terms.includes(term)).length]));
      return researchEntries.records.flatMap(study => {
        const terms = study.terms.filter(term => matched.has(term));
        const relevance = terms.reduce((score, term) => score + 1 / Math.sqrt(frequencies.get(term)), 0);
        return terms.length ? [{ ...study, terms, relevance }] : [];
      }).sort((a, b) => b.relevance - a.relevance || b.year - a.year).slice(0, 8)
        .map(({ title, journal, year, doi, citation, terms }) => ({ title, journal, year, doi, citation, terms }));
    },
    context(matchesTerm, section, text) {
      const discovered = matchedTerms(text);
      const direct=library.recommendations(text,section).hits.map(hit=>hit.entry);
      const relevantTerms = [...new Set([...direct,...terms.filter(entry => discovered.has(entry.heading) || matchesTerm(entry.heading,text))])].slice(0,16);
      const relevantPatterns = library.rankPatterns(section,new Set(relevantTerms.map(entry=>entry.heading))).slice(0,8);
      return [...relevantTerms, ...relevantPatterns].map(entry => ({ termOrIntent: entry.heading,
        guidance: entry.note, example: entry.example, section: entry.group_name }));
    }
  };
}
