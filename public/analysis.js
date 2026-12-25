import { dictionaryTranslation } from './translation.js';
export { translationDirection, translationGlossary } from './translation.js';

export const wordPattern = /[\p{L}\p{N}]+(?:[’'\-][\p{L}\p{N}]+)*/gu;

export function words(text) {
  return Array.from(text.matchAll(wordPattern), match => ({
    text: match[0], index: match.index, end: match.index + match[0].length
  }));
}

export function sentences(text) {
  if (typeof Intl.Segmenter === 'function') {
    return [...new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)]
      .map(({ segment, index }) => ({ text: segment, index }));
  }
  return [...text.matchAll(/[^.!?\n]+[.!?]*/g)].map(match => ({ text: match[0], index: match.index }));
}

const verbose = [
  [/\bin order to\b/gi, 'to'], [/\bdue to the fact that\b/gi, 'because'],
  [/\bat this point in time\b/gi, 'now'], [/\bin the event that\b/gi, 'if'],
  [/\bfor the purpose of\b/gi, 'for'], [/\ba large number of\b/gi, 'many'],
  [/\bin spite of the fact that\b/gi, 'although'], [/\beach and every\b/gi, 'every'],
  [/\bfinal outcome\b/gi, 'outcome'], [/\bprior to\b/gi, 'before']
];
const inclusive = [
  [/\bchairman\b/gi, 'chair'], [/\bmanpower\b/gi, 'staffing'],
  [/\bmankind\b/gi, 'humanity'], [/\bman-made\b/gi, 'human-made'], [/\bpoliceman\b/gi, 'police officer']
];
const typos = { teh: 'the', recieve: 'receive', seperate: 'separate', definately: 'definitely', accomodate: 'accommodate' };

export function matchCase(original, replacement) {
  if (!replacement) return '';
  if (original === original.toUpperCase()) return replacement.toUpperCase();
  return /^[A-Z]/.test(original) ? replacement[0].toUpperCase() + replacement.slice(1) : replacement;
}

const paragraphBoundary = /[\u0000-\u0008\u000a-\u001f\ufffc]/;

export function reviewReplacements(issue) {
  if (typeof issue.original !== 'string' || !issue.original || paragraphBoundary.test(issue.original)) return [];
  const values = [...(Array.isArray(issue.alternatives) ? issue.alternatives : []), issue.replacement];
  return [...new Set(values)].filter(value => typeof value === 'string' && value !== issue.original && !paragraphBoundary.test(value));
}

export function isActionableReview(issue) {
  return typeof issue.message === 'string' && Boolean(issue.message.trim()) && reviewReplacements(issue).length > 0;
}

const comparisonEnd = /, compared (?:with|to) (?<value>[~≈≃<>≤≥±−-]?\s*\d[^,;!?]*?) for (?<sample>(?:the|an?) [\p{L}][\p{L}\p{N} -]{1,65})\.$/iu;
const measuredValue = /\b(?:showed|exhibited|had|yielded|gave) (?:a|an|the) (?<metric>[\p{L}][\p{L}\p{N}-]*(?: [\p{L}][\p{L}\p{N}-]*){0,5}) of [~≈≃<>≤≥±−-]?\s*\d[^,;!?]*$/iu;
const independentClause = /^(?:we|they|it|i|(?:the|this|these|that|those) [\p{L}][\p{L}\p{N}-]*(?: [\p{L}][\p{L}\p{N}-]*){0,6}?)\s+(?:is|are|was|were|has|have|had|can|could|may|might|will|would|did|showed|remained|increased|decreased|varied|produced|measured|reported|recorded|used|contained|required|reached|gave|yielded)\b/iu;

function splitLongSentence(original) {
  if (paragraphBoundary.test(original) || /["“”‘’]/u.test(original)) return null;
  const comparison = comparisonEnd.exec(original);
  if (comparison) {
    const first = original.slice(0, comparison.index);
    const measurement = measuredValue.exec(first);
    if (measurement && !/\b(?:may|might|could|would|estimated|predicted|expected)\b/i.test(first)) {
      const { value, sample } = comparison.groups;
      return {
        replacement: first + '. The corresponding ' + measurement.groups.metric + ' for ' + sample + ' was ' + value + '.',
        message: 'Put the comparison in its own sentence to make both measured values easier to read.'
      };
    }
  }
  for (const boundary of original.matchAll(/;[ \t]+(?:however,[ \t]+)?|,[ \t]+(?:and|but)[ \t]+/gi)) {
    const first = original.slice(0, boundary.index).trimEnd();
    const second = original.slice(boundary.index + boundary[0].length);
    if (!independentClause.test(first) || !independentClause.test(second) || words(first).length < 8 || words(second).length < 8 ||
        /[;:]/.test(first) || /[;:]/.test(second)) continue;
    const contrast = /but|however/i.test(boundary[0]);
    const next = contrast ? 'However, ' + second : second[0].toUpperCase() + second.slice(1);
    return { replacement: first + '. ' + next, message: 'Split two independent clauses into separate sentences for readability.' };
  }
  return null;
}

export function longSentenceSuggestions(text) {
  return sentences(text).flatMap(sentence => {
    const original = sentence.text.trim();
    if (words(original).length < 35) return [];
    const change = splitLongSentence(original);
    return change ? [{ start: sentence.index + sentence.text.indexOf(original), original, category: 'Fluency',
      ...change, rule: 'long-sentence', source: 'Local' }] : [];
  });
}

export function localReview(text) {
  const issues = [];
  const add = (match, category, message, replacement, rule) => {
    issues.push({ start: match.index, original: match[0], category, message, replacement, rule, source: 'Local' });
  };
  for (const match of text.matchAll(/\b([A-Za-z]+)[ \t]+\1\b/gi)) {
    add(match, 'Grammar', 'Check whether this word needs to appear twice.', match[1], 'repeated-word');
  }
  for (const match of text.matchAll(/(?:^|(?<=[.!?\r\n]))[ \t]*(?:(?:the|these|those) (?:samples|results|measurements|membranes|catalysts)[ \t]+(was)|(?:this|that) (?:sample|result|measurement|membrane|catalyst)[ \t]+(were))\b/gi)) {
    const original = match[1] ?? match[2];
    add({ index: match.index + match[0].length - original.length, 0: original }, 'Grammar',
      'Match the verb to the number of the subject.', matchCase(original, match[1] ? 'were' : 'was'), 'subject-verb-agreement');
  }
  for (const match of text.matchAll(/(?<![\p{L}\p{N}])i(?=(?:[’'](?:m|ve|ll|d|re))?\s+\p{L})/gu)) {
    add(match, 'Grammar', 'Capitalize the first-person pronoun I.', 'I', 'first-person');
  }
  for (const match of text.matchAll(/\b(?:teh|recieve|seperate|definately|accomodate)\b/gi)) {
    add(match, 'Spelling', 'Correct a common spelling error.', matchCase(match[0], typos[match[0].toLowerCase()]), 'common-typo');
  }
  for (const match of text.matchAll(/\S {2,}(?=\S)/g)) {
    add(match, 'Punctuation', 'Use one space between words.', match[0][0] + ' ', 'double-space');
  }
  for (const match of text.matchAll(/\w +[,.!?;:](?=\s|$)/g)) {
    add(match, 'Punctuation', 'Remove the space before punctuation.', match[0].replace(/ +/, ''), 'punctuation-space');
  }
  for (const [category, rules, message] of [
    ['Clarity', verbose, 'Consider a shorter phrase.'], ['Inclusive language', inclusive, 'Consider gender-neutral wording.']
  ]) {
    for (const [pattern, replacement] of rules) {
      for (const match of text.matchAll(pattern)) add(match, category, message, matchCase(match[0], replacement), pattern.source);
    }
  }
  issues.push(...longSentenceSuggestions(text));
  return issues.sort((a, b) => a.start - b.start);
}

export function writingStats(text) {
  const count = words(text).length;
  const sentenceCount = sentences(text).filter(sentence => words(sentence.text).length).length;
  return { words: count, sentences: sentenceCount, minutes: Math.ceil(count / 220) };
}

const suggestionGroups = {
  Spelling: 'mechanics', Grammar: 'mechanics', Punctuation: 'mechanics', Style: 'voice', Tone: 'voice',
  'Inclusive language': 'voice', Terminology: 'terms'
};

export function filterSuggestions(text, issues, profile) {
  const hidden = new Set(profile.hiddenGroups ?? []);
  const quotes = profile.excludeQuotes ? [...text.matchAll(/“[^”\r\n]+”|"[^"\r\n]+"/g)] : [];
  return issues.filter(issue => isActionableReview(issue) && !hidden.has(suggestionGroups[issue.category] ?? 'clarity') &&
    !quotes.some(quote => issue.start < quote.index + quote[0].length && issue.start + issue.original.length > quote.index));
}

export function sentenceAt(text, cursor) {
  const segments = sentences(text);
  const sentence = segments.find(part => part.index + part.text.length > cursor) ?? segments.at(-1);
  if (!sentence) return null;
  const original = sentence.text.trim();
  return original ? { original, start: sentence.index + sentence.text.indexOf(original) } : null;
}

const conciseCopy = /\b(?:in order to|due to the fact that|at this point in time|in the event that|for the purpose of|in spite of the fact that|each and every|prior to)\b/i;

export function quickPassageEdit(text, mode, preferences = {}) {
  return quickPassageSuggestion(text, mode, preferences)?.replacement;
}

export function quickPassageSuggestion(text, mode, preferences = {}) {
  if (mode === 'en-zh' || mode === 'zh-en') {
    const replacement = dictionaryTranslation(text, mode, preferences.dialect);
    if (replacement) return { replacement, messages: ['Use the bilingual glossary translation for this term.'] };
    return;
  }
  if (!/[a-z]/i.test(text) || text.length > 220 || /[\r\n\v\f“”"]|‘[^’]+’|(?<!\w)'[^'\r\n]+'(?!\w)/u.test(text) ||
      preferences.style || preferences.styleRules) return;
  if (mode === 'conversational') {
    const repeated = /^We repeated ((?:the )?(measurements|tests)) (?:in order )?to ([a-z][^.!?;:]+)\.$/.exec(text);
    if (repeated) {
      const [, object, action, purpose] = repeated;
      return { replacement: `We ${action === 'tests' ? 'ran' : 'took'} ${object} again to ${purpose}.`,
        messages: ['Use a familiar verb phrase to describe the repeated action.'] };
    }
    return;
  }
  if (mode === 'academic') {
    const purposeClause = /^We ((?:repeated|measured|recorded|conducted|performed|tested|collected|compared) [^,.?!;:]+?) in order to ([a-z][^.!?;,]+)\.$/.exec(text);
    if (purposeClause) {
      const [, action, purpose] = purposeClause;
      return { replacement: `To ${purpose}, we ${action}.`, messages: ['State the purpose first, followed by the experimental action.'] };
    }
    return;
  }
  if (!['professional', 'shorten', 'clarity', 'rewrite'].includes(mode)) return;
  const edits = localReview(text).filter(issue => conciseCopy.test(issue.original) && issue.category === 'Clarity' ||
    ['subject-verb-agreement', 'double-space', 'punctuation-space'].includes(issue.rule) ||
    issue.rule === 'common-typo' && issue.original !== issue.original.toUpperCase());
  if (!edits.length) return;
  let end = 0;
  let result = '';
  const messages = new Set();
  for (const edit of edits) {
    if (edit.start < end) continue;
    result += text.slice(end, edit.start) + edit.replacement;
    end = edit.start + edit.original.length;
    messages.add(edit.message);
  }
  const replacement = result + text.slice(end);
  if (mode === 'shorten' && replacement.length >= text.length) return;
  return { replacement, messages: [...messages] };
}

export function compareSources(text, sources) {
  const target = words(text);
  const normalize = word => word.text.toLowerCase().replaceAll('’', "'");
  const key = (tokens, start) => tokens.slice(start, start + 8).map(normalize).join(' ');
  const covered = new Set();
  const results = [];

  for (const source of sources) {
    const reference = words(source.text);
    const index = new Set();
    for (let i = 0; i <= reference.length - 8; i++) index.add(key(reference, i));
    const matches = [];
    let current;
    for (let i = 0; i <= target.length - 8; i++) {
      if (!index.has(key(target, i))) continue;
      const end = i + 8;
      if (current && i < current.end) current.end = end;
      else {
        current = { start: i, end };
        matches.push(current);
      }
    }
    let matchedWords = 0;
    const passages = [];
    for (const { start, end } of matches) {
      matchedWords += end - start;
      for (let i = start; i < end; i++) covered.add(i);
      if (passages.length < 12) passages.push(text.slice(target[start].index, target[end - 1].end));
    }
    if (matchedWords) results.push({ name: source.name, matchedWords, passages });
  }
  return { results: results.sort((a, b) => b.matchedWords - a.matchedWords), matchedWords: covered.size, totalWords: target.length };
}
