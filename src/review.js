import nspell from 'nspell';
import american from 'dictionary-en';
import british from 'dictionary-en-gb';
import { isActionableReview, localReview, matchCase, words } from '../public/analysis.js';
import { RequestError, upstream } from './errors.js';
import { isUnitSymbol, unitsPreserved } from './scientific-units.js';
import { scientificSpellingMask } from './chemical-dictionary.js';

const dictionaries = { 'en-US': nspell(american), 'en-GB': nspell(british) };

export function styleRuleIssues(text, rules, limit = 100) {
  const issues = [];
  const lines = String(rules ?? '').split(/\r?\n/).filter(line => line.includes('=>')).slice(0, 40);
  for (const [index, line] of lines.entries()) {
    const [phrase, replacement] = line.split('=>').map(value => value.trim());
    if (!phrase || !replacement || phrase.length > 120 || replacement.length > 120 || phrase.toLowerCase() === replacement.toLowerCase()) continue;
    const literal = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${literal}(?![\\p{L}\\p{N}])`, 'giu');
    for (const match of text.matchAll(pattern)) {
      issues.push({ start: match.index, original: match[0], replacement: matchCase(match[0], replacement),
        category: 'Style', message: 'Use the phrasing in your writing preferences.', source: 'Personal style', rule: `personal-${index}` });
      if (issues.length >= limit) return issues;
    }
  }
  return issues;
}

export async function reviewText(text, preferences, languageToolUrl, limit = 150) {
  const { dialect, dictionary } = preferences;
  const spell = dictionaries[dialect];
  const accepted = new Set(dictionary.map(word => word.toLowerCase()));
  const issues = [...styleRuleIssues(text, preferences.styleRules, limit === Infinity ? limit : 100), ...localReview(text)];
  const localSpellingOffsets = new Set(issues.filter(issue => issue.category === 'Spelling').map(issue => issue.start));
  const spellingCache = new Map();
  const urls = [...text.matchAll(/(?:https?:\/\/|www\.)[^\s<>]+|[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi)];
  let urlIndex = 0;

  const tokens = words(text);
  const protectedSpelling = scientificSpellingMask(text,tokens);
  for (const token of tokens) {
    if (issues.length >= limit) break;
    while (urls[urlIndex] && urls[urlIndex].index + urls[urlIndex][0].length <= token.index) urlIndex++;
    if (urls[urlIndex] && urls[urlIndex].index <= token.index) continue;
    const word = token.text.replaceAll('’', "'");
    const lower = word.toLowerCase();
    if (!/^[a-z][a-z'-]{2,34}$/i.test(word) || !/[a-z]/.test(word) || /[A-Z]/.test(word.slice(1)) ||
        isUnitSymbol(word) || accepted.has(lower) || protectedSpelling(token.index,token.text.length) ||
        localSpellingOffsets.has(token.index) || spell.correct(word) || spell.correct(lower)) continue;
    if (!spellingCache.has(lower)) spellingCache.set(lower, spell.suggest(lower).slice(0, 4));
    const options = spellingCache.get(lower).map(value => matchCase(word, value));
    if (!options.length) continue;
    issues.push({ start: token.index, original: token.text, replacement: options[0],
      alternatives: options, category: 'Spelling', message: 'Check the spelling or add this word to your dictionary.',
      source: 'Dictionary', rule: 'dictionary' });
  }

  let notice;
  if (languageToolUrl) {
    try {
      const response = await upstream(languageToolUrl, {
        method: 'POST', body: new URLSearchParams({ text, language: dialect, enabledOnly: 'false' })
      }, 'LanguageTool');
      if (!response.ok) throw new RequestError(502, 'LanguageTool could not check this text.');
      const { matches } = await response.json();
      for (const match of matches ?? []) {
        if (!Number.isInteger(match.offset) || match.offset < 0 || !Number.isInteger(match.length) ||
            match.length < 1 || match.offset + match.length > text.length) continue;
        const original = text.slice(match.offset, match.offset + match.length);
        const category = match.rule?.issueType === 'misspelling' ? 'Spelling' :
          ({ punctuation: 'Punctuation', style: 'Clarity', typography: 'Punctuation' }[match.rule?.issueType] ?? 'Grammar');
        if (category === 'Spelling' && accepted.has(original.toLowerCase())) continue;
        const alternatives = (Array.isArray(match.replacements) ? match.replacements : []).slice(0, 4).map(item => item?.value)
          .filter(value => typeof value === 'string' && unitsPreserved(original, value));
        const message = [match.message, match.shortMessage].find(value => typeof value === 'string' && value.trim());
        issues.push({ start: match.offset, original, category, alternatives, replacement: alternatives[0],
          message, source: 'LanguageTool', rule: match.rule?.id });
      }
    } catch (error) {
      notice = error instanceof RequestError ? error.message : 'LanguageTool returned an unreadable response.';
    }
  }

  const seen = new Set();
  return { notice, issues: issues.sort((a, b) => a.start - b.start).filter(issue => {
    if (!isActionableReview(issue)) return false;
    if (issue.category === 'Spelling' && (accepted.has(issue.original.toLowerCase()) ||
        protectedSpelling(issue.start,issue.original.length))) return false;
    const key = JSON.stringify([issue.start, issue.original, issue.replacement]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, limit) };
}
