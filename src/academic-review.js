import { isActionableReview, longSentenceSuggestions, matchCase } from '../public/analysis.js';
import { sectionHeading } from '../public/passage-context.js';
import { scientificRelationsPreserved } from '../public/scientific-relations.js';
import { claimConflict } from './english-claims.js';
import { reviewPayload, reviewResult } from './ai.js';

export const academicModes = {
  academic: 'Academic style', terminology: 'Terminology', rewrite: 'Sentence structure',
  concise: 'Concision', paraphrase: 'Paraphrase', expand: 'Expansion'
};

const sectionNames = {
  abstract: 'Abstract', introduction: 'Introduction', methods: 'Methods', results: 'Results',
  discussion: 'Discussion', supplementary: 'Supplementary Information', response: 'Reviewer response', unknown: 'Unclassified'
};

const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordRegex = (phrase, flags = 'iu') => new RegExp(`(?<![\\p{L}\\p{N}-])${escapeRegex(phrase)}(?![\\p{L}\\p{N}-])`, flags);
const matchesTerm = (term, text) => wordRegex(term).test(text);

export function detectSections(text, requested = 'auto') {
  if (Object.hasOwn(sectionNames, requested) && requested !== 'unknown') return [{ section: requested, offset: 0 }];
  const sections = [{ section: 'unknown', offset: 0 }];
  for (const match of text.matchAll(/[^\r\n\v\f]+/g)) {
    const section = sectionHeading(match[0]);
    if (section && sections.at(-1).section !== section) sections.push({ section, offset: match.index });
  }
  if (sections.length > 1) return sections;
  const support = /\b(?:supplementary information|supporting information|SI file|(?:table|figure) S\d+)\b/i.test(text);
  const reviewer = /\b(?:reviewer|we thank the reviewer|the authors should|the authors are requested)\b/i.test(text);
  if (reviewer || support) sections[0].section = reviewer ? 'response' : 'supplementary';
  return sections;
}

function sectionAt(sections, offset) {
  return sections.findLast(section => section.offset <= offset)?.section ?? 'unknown';
}

function edit(issues, start, original, replacement, category, message, rule) {
  const proposal = { start, original, replacement, category, message, rule, source: 'Academic corpus' };
  if (isActionableReview(proposal)) issues.push(proposal);
}

export function academicReview(text, mode, requestedSection, corpus, userDictionary = [], limit = 150) {
  const sections = detectSections(text, requestedSection);
  const issues = [];
  const allowed = candidate => mode === 'academic' || mode === candidate;
  for (const rule of corpus.rules) {
    if (!allowed(rule.mode)) continue;
    if (mode === 'academic' && rule.mode === 'terminology' && rule.phrase === 'SI file') continue;
    const acronym = /^[A-Z]{2,}$/.test(rule.phrase);
    const matches = text.matchAll(wordRegex(rule.phrase, acronym ? 'gu' : 'giu'));
    const following = rule.following ? new RegExp(`^[ \\t]+(?:${rule.following})(?=$|[ \\t,.:;)])`, 'i') : null;
    const definition = rule.first_use ? rule.replacement.match(/^(.*?) \(([A-Z]+)\)/) : null;
    if (definition) {
      const [, fullname, abbreviation] = definition;
      const a = escapeRegex(fullname);
      const b = escapeRegex(abbreviation);
      if (new RegExp(`(?:${a}\\s*\\(\\s*${b}|${b}\\s*\\(\\s*${a})\\s*\\)`, 'i').test(text)) continue;
    }
    for (const match of matches) {
      const section = sectionAt(sections, match.index);
      const after = text.slice(match.index + match[0].length, match.index + match[0].length + 28);
      if (rule.sections.length && !rule.sections.includes(section)) continue;
      if (rule.first_use && match.index > 0 && /\($/.test(text.slice(0, match.index).trimEnd())) break;
      if (following && !following.test(after)) {
        if (rule.first_use) break;
        continue;
      }
      const replacement = acronym ? rule.replacement : matchCase(match[0], rule.replacement);
      edit(issues, match.index, match[0], replacement, academicModes[rule.mode], rule.note, `academic-${rule.id}`);
      if (rule.first_use) break;
    }
  }

  if (allowed('terminology')) {
    const unitContext = '(?=\\s+(?:(?:of|was|is|reached)\\s+)?[≤≥<>≈~]?\\s*\\d+(?:\\.\\d+)?\\s*';
    for (const [term, replacement, unit] of [['permeability', 'permeance', 'GPU'], ['permeance', 'permeability', 'Barrer']]) {
      const pattern = new RegExp(`\\b${term}\\b${unitContext}${unit}\\b)`, 'gi');
      for (const match of text.matchAll(pattern)) {
        edit(issues, match.index, match[0], matchCase(match[0], replacement), academicModes.terminology,
          `${unit} normally denotes ${replacement} in membrane reporting. Confirm the normalization before applying.`, `academic-unit-${unit}`);
      }
    }
  }

  if (allowed('rewrite')) {
    for (const match of text.matchAll(/(?:^|(?<=[.!?][ \t])|(?<=[\r\n]))As shown in ((?:Fig\.|Figure|Table)\s+S?\d+[a-z]?), ([a-z][^\r\n.!?]{8,170})\./gim)) {
      const [, reference, clause] = match;
      if (clause.includes(';') || clause.includes('(')) continue;
      const replacement = `${clause[0].toUpperCase()}${clause.slice(1)} (${reference}).`;
      if (scientificTokensPreserved(match[0], replacement, corpus.termNames, userDictionary)) {
        edit(issues, match.index, match[0], replacement, academicModes.rewrite, 'Lead with the observed result, then give the figure or table reference.', 'academic-result-first');
      }
    }
  }
  if (mode === 'rewrite') issues.push(...longSentenceSuggestions(text).map(issue => ({ ...issue, category: academicModes.rewrite })));
  const section = sections.find(part => part.section !== 'unknown')?.section ?? 'unknown';
  return { issues: issues.sort((a, b) => a.start - b.start).slice(0, limit), section: sectionNames[section],
    sections: [...new Set(sections.filter(part => part.section !== 'unknown').map(part => sectionNames[part.section]))] };
}

const references = /\b(?:(?:Supplementary|Extended Data)\s+)?(?:Fig(?:ure)?\.?|Table|Eq(?:uation)?\.?|Scheme|Section)\s+[A-Z]?\d+[a-z]?(?:[–-]\d+[a-z]?)?|\[\d+(?:\s*[,–-]\s*\d+)*\]|\([^()\n]*\b(?:19|20)\d{2}[a-z]?[^()\n]*\)/giu;
const numerals = /(?:[≤≥<>±≈~+−-]\s*)?\p{N}+(?:[.,]\p{N}+)*(?:[ \t\u00a0]*(?:°[CFK]|wt[ \t]*%|mol[ \t]*%|%|ppm|ppb|[µμmk]?g\b|[µμmk]?L\b|[mkM]?Pa\b|bar\b|atm\b|GPU\b|Barrer\b|[µμnm]m\b|h\b|min\b|s\b|K\b|mA\b|V\b|Da\b))?/gu;
const formulae = /(?<![\p{Script=Latin}\p{N}])(?:[A-Z][a-z]?\p{N}*(?:[A-Z][a-z]?\p{N}*)+|[A-Z][a-z]?\p{N}+)(?:[⁺⁻]|[+-](?!\p{Script=Latin}))?(?![\p{Script=Latin}\p{N}])/gu;
const unitExponents = /[\p{L}µμ]+(?:[⁻−-]\p{N}+|[²³])(?![\p{L}\p{N}])/gu;
const uncertainty = /\b(?:not|no|never|without|cannot|may|might|could|would|can|possibly|perhaps|likely|unlikely|approximately|about)\b/gi;
// In the stock figure lead-in "it can be seen that", can describes the reader's
// view. A modal in the actual finding must still be preserved independently.
const modality = text => collect(text.toLowerCase().replace(/\bit can be (?:clearly )?seen\s+(?:(?:from|in)\s+)?that\b/g, ' '), uncertainty).sort();

const collect = (value, pattern) => [...value.matchAll(pattern)].map(match => match[0]);
const same = (first, second) => JSON.stringify(first) === JSON.stringify(second);

export function scientificIdentifiersPreserved(original, replacement, allowReordering = false, normalizeUnitSpacing = false) {
  if (!same(collect(original, references).sort(), collect(replacement, references).sort())) return false;
  const before = original.replace(references, ' ');
  const after = replacement.replace(references, ' ');
  return [numerals, formulae, unitExponents].every(pattern => {
    const measures = value => collect(value, pattern).map(token => normalizeUnitSpacing && pattern === numerals ? token.replace(/[ \t\u00a0]+/g, '') : token);
    const first = measures(before);
    const second = measures(after);
    return allowReordering ? same(first.sort(), second.sort()) : same(first, second);
  });
}

export function scientificTokensPreserved(original, replacement, terms, userDictionary = [], allowReordering = false) {
  if (!scientificIdentifiersPreserved(original, replacement, allowReordering)) return false;
  const before = original.replace(references, ' ');
  const after = replacement.replace(references, ' ');
  if (!same(modality(before), modality(after))) return false;
  if (!scientificRelationsPreserved(before, after) || claimConflict(before, after)) return false;
  const tracked = [...terms, ...userDictionary, 'solvent recovery', 'yield', 'conversion', 'purity', 'recovery',
    'absorbed', 'adsorbed', 'acetone', 'isopropanol', 'hexane', 'water', 'pH', 'significant'];
  return tracked.every(term => {
    const pattern = wordRegex(term, 'giu');
    const difference = collect(after, pattern).length - collect(before, pattern).length;
    if (difference === 0) return true;
    const acronym = { 'molecular weight cut-off': 'MWCO', 'Supplementary Information': 'SI' }[term];
    return difference === 1 && acronym && wordRegex(acronym, 'u').test(before) &&
      after.toLowerCase().includes(`${term} (${acronym})`.toLowerCase());
  });
}

const modes = {
  academic: 'Suggest restrained academic wording, precise terminology and clearer syntax.',
  terminology: 'Suggest context-specific word or phrase replacements only. Preserve technical terms when the metric or chemical referent would change.',
  rewrite: 'Rewrite whole sentences for direct structure and fluent academic English.',
  concise: 'Shorten wording while retaining all claims and technical detail.',
  paraphrase: 'Reconstruct the sentence in the author’s voice while keeping meaning and attribution. Preserve quotations and citations. Do not optimize for evading similarity detectors.',
  expand: 'Expand abbreviations with clearly established meanings or make relationships already stated in the document explicit. Do not introduce missing values, methods, conclusions, or references.'
};

export function academicPayload(text, mode, requestedSection, preferences, corpus) {
  const profile = reviewPayload(text, preferences);
  const sections = detectSections(text, requestedSection);
  const mainSection = sections.filter(part => part.section !== 'unknown');
  const section = mainSection.length === 1 ? mainSection[0].section : 'unknown';
  const input = JSON.parse(profile.input);
  return { ...profile,
    instructions: `${profile.instructions} You edit chemistry and chemical-engineering manuscripts. ${modes[mode]} Use the supplied corpus as usage guidance only. Do not import scientific facts, prose, or citations from the usage examples. Preserve chemicals, variables, values, units, directions of change, modality, uncertainty, and exact reference identifiers. Avoid altering the authors’ interpretation. Prefer a short safe edit when the range is longer than 240 characters.`,
    input: JSON.stringify({ ...input, sections, corpus: corpus.context(matchesTerm, section, text) }) };
}

export function checkedAcademicResult(text, mode, output, corpus, dictionary, provider) {
  const { issues, summary, tone } = reviewResult(text, output, provider);
  return { summary, tone, issues: issues.filter(issue => issue.replacement.trim() &&
    scientificTokensPreserved(issue.original, issue.replacement, corpus.termNames, dictionary) &&
    (mode !== 'concise' || issue.replacement.length < issue.original.length) &&
    (mode !== 'expand' || issue.replacement.length > issue.original.length))
    .map(issue => ({ ...issue, category: mode === 'academic' ? issue.category : academicModes[mode], source: provider })) };
}
