import { translationTerms } from './translation-terms.js';

export const isTranslation = mode => mode === 'en-zh' || mode === 'zh-en';
const normalize = text => text.trim().replace(/[‐‑–]/g, '-').replace(/[ \t\u00a0]+/g, ' ');
const fromEnglish = new Map();
const fromChinese = new Map();
const acronym = /^[A-Z][A-Z0-9-]+s?$/;
const british = new Map([
  ['analyze', 'analyse'], ['modeling', 'modelling'], ['hollow fiber membrane', 'hollow fibre membrane'], ['vapor pressure', 'vapour pressure']
]);
for (const [en, zh, englishAliases, chineseAliases] of translationTerms) {
  const aliases = englishAliases?.split(',') ?? [];
  const uk = en.replace(/iz(ation|ed|e)\b/g, 'is$1');
  if (uk !== en && aliases.includes(uk)) british.set(en, uk);
  for (const name of [en, ...aliases]) {
    const key = normalize(name).toLowerCase();
    fromEnglish.set(key, { value: zh, exact: acronym.test(name) ? name : null });
  }
  for (const name of [zh, ...(chineseAliases?.split(',') ?? [])]) {
    // A Chinese noun and verb may coincide, e.g. 吸附. Prefer the primary term.
    if (!fromChinese.has(name)) fromChinese.set(name, en);
  }
}
const englishForm = (term, dialect) => dialect === 'en-GB' ? british.get(term) ?? term : term;

const punctuation = { '.': '。', ',': '，', '!': '！', '?': '？', ':': '：', ';': '；' };
const reverseMarks = Object.fromEntries(Object.entries(punctuation).map(([from, to]) => [to, from]));

export function dictionaryTranslation(text, mode, dialect) {
  if (!isTranslation(mode) || text.length > 100 || /[\r\n\v\f]/.test(text)) return;
  const source = normalize(text);
  const end = /[.,!?:;。，！？：；]$/.test(source) ? source.at(-1) : '';
  const term = end ? source.slice(0, -1).trim() : source;
  if (mode === 'zh-en') {
    const en = englishForm(fromChinese.get(term), dialect);
    if (en) return en + (reverseMarks[end] ?? end);
  } else {
    if (term === 'NO') return; // Nitric oxide, not the word "no".
    const entry = fromEnglish.get(term.toLowerCase());
    if (entry && (!entry.exact || entry.exact === term)) return entry.value + (punctuation[end] ?? end);
  }
}

export function translationDirection(text) {
  // Do not offer a translation for numbers, stand-alone units or formulae.
  const trimmed = text.trim();
  if (!trimmed || /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Cyrillic}\p{Script=Arabic}]/u.test(trimmed)) return null;
  if (dictionaryTranslation(trimmed, 'en-zh') || /^[A-Z]{5,}$/.test(trimmed)) return 'en-zh';
  const chinese = (trimmed.match(/\p{Script=Han}/gu) ?? []).length;
  const content = trimmed.replace(/\b(?:Fig(?:ure)?\.?|Table|Eq\.?)\s*[A-Z]?\d+[a-z]?\b/gi, '')
    .replace(/[\d.]+\s*(?:°\s*[CFK]|[mkM]?Pa|bar|atm|GPU|Barrer|ppm|wt\s*%|[μµmkn]?[gLm]|min|h|s|K)\b/g, '')
    .replace(/(?<![a-zA-Z])(?:[A-Z][a-z]?\p{N}*){2,}(?![a-zA-Z])|(?<![a-zA-Z])[A-Z][a-z]?\p{N}+(?![a-zA-Z])/gu, '');
  const latin = content.match(/\p{Script=Latin}+/gu) ?? [];
  const english = latin.filter(token => token.length > 1 && token !== token.toUpperCase()).length;
  if (chinese && (english <= 1 || chinese >= english * 2)) return 'zh-en';
  return latin.length ? 'en-zh' : null;
}

function phrases(map) {
  return [...map.keys()].filter(k => k.length > 1).sort((a, b) => b.length - a.length)
    .map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
}
const englishPattern = new RegExp('(?<![a-z])(?:' + phrases(fromEnglish) + ')(?![a-z])', 'gi');
const chinesePattern = new RegExp(phrases(fromChinese), 'g');

// Longest matches first so water flux and flux do not compete for the same span.
export function translationGlossary(text, mode, dialect) {
  if (!isTranslation(mode)) return [];
  const pattern = mode === 'en-zh' ? englishPattern : chinesePattern;
  const matches = new Set();
  for (const [term] of normalize(text).matchAll(pattern)) {
    const translation = dictionaryTranslation(term, mode, dialect);
    if (translation) matches.add(term + ' → ' + translation);
    if (matches.size >= 12) break;
  }
  return [...matches];
}
