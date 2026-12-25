const word = /[\p{L}\p{N}]+(?:[-‑][\p{L}\p{N}]+)*/gu;
const connectors = new Set(['a', 'an', 'and', 'for', 'in', 'of', 'on', 'the', 'to', 'with']);
const variants = [
  ['color', 'colour'], ['gray', 'grey'], ['fiber', 'fibre'], ['behavior', 'behaviour'],
  ['modeling', 'modelling'], ['aluminum', 'aluminium'], ['sulfur', 'sulphur'],
  ['labeling', 'labelling'], ['characterization', 'characterisation'], ['analyzed', 'analysed']
];
const quantities = [
  { kind: 'temperature', name: 'temperature', units: ['°\\s*C', '°\\s*F', 'K'] },
  { kind: 'pressure', name: 'pressure', units: ['MPa', 'kPa', 'Pa', 'mbar', 'bar', 'atm', 'psi'] },
  { kind: 'flow', name: '(?:flow rate|volumetric flow)', units: ['(?:mL|L)\\s*(?:/\\s*(?:min|h|s)|(?:min|h|s)[⁻−-]1)', 'm[³3]\\s*/\\s*(?:h|s)'] },
  { kind: 'length', name: '(?:membrane thickness|film thickness|pore diameter|particle size)', units: ['nm', '[µμ]m', 'mm', 'cm', 'm'] }
];

function location(match, key = match[0], relative = 0) {
  return { start: match.index + relative, original: key };
}

function addIndex(groups, id, key, occurrence) {
  if (!groups.has(id)) groups.set(id, new Map());
  const entries = groups.get(id);
  if (!entries.has(key)) entries.set(key, occurrence);
}

function expansion(text, end, short) {
  const before = text.slice(Math.max(0, end - 145), end).split(/[.!?;:\r\n()[\]]/).at(-1);
  const tokens = [...before.matchAll(word)].slice(-12);
  const initials = short.toLowerCase().replace(/-/g, '');
  if (!initials || /^\d/.test(initials)) return null;
  for (let first = tokens.length - 2; first >= 0; first--) {
    const phrase = tokens.slice(first);
    if (connectors.has(phrase[0][0].toLowerCase())) continue;
    const letters = phrase.flatMap(token => token[0].toLowerCase().split(/[-‑]/)).filter(token => !connectors.has(token)).map(token => token[0]).join('');
    if (letters === initials) return before.slice(tokens[first].index).trim();
  }
  return null;
}

export function inspectConsistency(text) {
  const findings = [];
  const definitions = new Map();
  for (const match of text.matchAll(/\(([A-Z][A-Z0-9-]{1,10})\)/g)) {
    const short = match[1];
    const full = expansion(text, match.index, short);
    if (full) addIndex(definitions, short, full.toLowerCase(), { label: full, ...location(match) });
  }
  for (const [key, options] of definitions) {
    const locations = [...options.values()];
    if (locations.length > 1) findings.push({ type: 'abbreviation-conflict', key, locations });
    const pattern = new RegExp('(?<![\\p{L}\\p{N}-])' + key + '(?![\\p{L}\\p{N}-])', 'gu');
    const first = pattern.exec(text);
    if (first && first.index < locations[0].start) {
      findings.push({ type: 'abbreviation-first-use', key, locations: [{ label: key, ...location(first) }, locations[0]] });
    }
  }

  const spellings = new Map(variants.flatMap(pair => pair.map(value => [value, pair[0]])));
  const seenVariants = new Map();
  for (const match of text.matchAll(word)) {
    const variant = match[0].toLowerCase();
    if (spellings.has(variant)) addIndex(seenVariants, spellings.get(variant), variant, { label: match[0], ...location(match) });
  }
  for (const [key, options] of seenVariants) {
    if (options.size > 1) findings.push({ type: 'spelling-variants', key, locations: [...options.values()] });
  }

  for (const { kind, name, units } of quantities) {
    const metric = new RegExp('\\b' + name + '\\b', 'i');
    const measurement = new RegExp('(?<![\\p{L}\\p{N}])(?:[+−-]?\\d+(?:[.,]\\d+)?)\\s*(' +
      units.join('|') + ')(?![\\p{L}\\p{N}/])', 'gu');
    const seen = new Map();
    for (const clause of text.matchAll(/[^\r\n\v\f;!?]+/g)) {
      for (const match of clause[0].matchAll(measurement)) {
        const nearby = clause[0].slice(Math.max(0, match.index - 55), match.index).split(/(?<!\d)\.(?!\d)/).at(-1);
        if (!metric.test(nearby)) continue;
        const unit = match[1].replace(/\s+/g, '').replace(/[μ]/g, 'µ');
        if (!seen.has(unit)) seen.set(unit, { start: clause.index + match.index, original: match[0] });
      }
    }
    if (seen.size > 1) findings.push({ type: 'unit-variants', key: kind, locations: [...seen.values()] });
  }
  return findings.sort((first, second) => first.locations[0].start - second.locations[0].start);
}

const referenceHeading = /^(?:\d+(?:\.\d+)*[.)]?\s+)?(?:references|literature cited|works cited|bibliography|参考文献)\s*[:：]?$/i;
const afterReferences = /^(?:appendix(?:\s+[A-Z0-9]+)?|supplementary (?:information|material)|supporting information|acknowledg(?:e)?ments|figure captions)\s*[:：]?$/i;
const numberedEntry = /^\s*(?:\[(\d+)\]|(\d+)[.)])\s+/;
const authorEntry = /^\s*([\p{L}][\p{L}’' -]{1,50}?)(?=,|\s+\((?:19|20)\d{2})/u;
const yearToken = /\b(?:19|20)\d{2}[a-z]?\b/i;
const doiToken = /\b10\.\d{4,9}\/[-._;()/:a-z0-9]+/gi;
const figureType = '(fig(?:ure)?s?\\.?|tables?|schemes?)';
const figureId = '[a-z]?\\d+[a-z]?';
const captions = new RegExp('^\\s*(?:supplementary\\s+)?' + figureType + '\\s+(' + figureId + ')(?=\\s*[:.]|\\s*[–—]|\\t)', 'i');
const figureMentions = new RegExp('\\b' + figureType + '\\s+(' + figureId + '(?:(?:\\s*(?:[-–—,]|\\band\\b|&)\\s*)' + figureId + '){0,8})\\b', 'gi');
const authorName = "[\\p{Lu}][\\p{L}’'-]+";
const parentheticalAuthor = new RegExp('^(' + authorName + ')(?:\\s+et\\s+al\\.|\\s+(?:&|and)\\s+' + authorName + ')?\\s*,?\\s*((?:19|20)\\d{2}[a-z]?)\\b', 'u');
const narrativeAuthor = new RegExp('\\b(' + authorName + ')(?:\\s+et\\s+al\\.|\\s+(?:&|and)\\s+' + authorName + ')?\\s*\\(((?:19|20)\\d{2}[a-z]?)\\)', 'gu');
const surnameKey = text => text.trim().normalize('NFKC').replace(/[’']/g, '').toLowerCase();
const numberedKey = text => String(Number(text));

function idKeys(raw) {
  const result = new Set();
  for (const part of raw.toLowerCase().split(/\s*(?:[,;&]|\band\b)\s*/)) {
    const [first, last] = part.split(/\s*[-–—]\s*/);
    const from = /^([a-z]?)(\d+)$/.exec(first);
    const to = /^([a-z]?)(\d+)$/.exec(last);
    if (from && to && (!to[1] || to[1] === from[1]) && Number(to[2]) >= Number(from[2]) && Number(to[2]) - Number(from[2]) < 50) {
      for (let number = Number(from[2]); number <= Number(to[2]); number++) result.add(from[1] + number);
    } else {
      result.add(first);
      if (last) result.add(last);
    }
  }
  return [...result];
}

function referenceDocument(text) {
  const body = [];
  const entries = [];
  const dois = new Map();
  let heading;
  let insideList = false;
  for (const line of text.matchAll(/[^\r\n\v\f\u0007]+/g)) {
    const trimmed = line[0].trim();
    if (referenceHeading.test(trimmed)) {
      heading ??= location(line);
      insideList = true;
      continue;
    }
    if (insideList && afterReferences.test(trimmed)) insideList = false;
    if (!insideList) { body.push(line); continue; }
    const number = numberedEntry.exec(line[0]);
    const author = authorEntry.exec(line[0]);
    const year = yearToken.exec(line[0]);
    if (number || author && year) {
      const anchor = number?.[0].trim() ?? author[1].trim();
      entries.push({ key: number ? numberedKey(number[1] ?? number[2]) : surnameKey(author[1]) + ' ' + year[0].toLowerCase(),
        numbered: Boolean(number), label: trimmed.slice(0, 72), ...location(line, anchor, line[0].indexOf(anchor)) });
    }
    for (const match of line[0].matchAll(doiToken)) {
      let doi = match[0].replace(/[.;]+$/, '');
      if (doi.endsWith(')') && !doi.includes('(')) doi = doi.slice(0, -1);
      const key = doi.toLowerCase();
      if (!dois.has(key)) dois.set(key, []);
      dois.get(key).push({ original: doi, start: line.index + match.index });
    }
  }
  return { body, entries, heading, dois };
}

function citationMentions(body, numbered) {
  const matches = [];
  for (const line of body) {
    if (numbered) {
      for (const token of line[0].matchAll(/\[(\d+(?:\s*(?:[,;–—-])\s*\d+){0,14})\]/g)) {
        matches.push({ keys: idKeys(token[1]).map(numberedKey), start: line.index + token.index, original: token[0] });
      }
    } else {
      for (const token of line[0].matchAll(/\(([^()\r\n]{3,130})\)/g)) {
        const keys = token[1].split(/\s*;\s*/).map(item => parentheticalAuthor.exec(item.trim())).filter(Boolean)
          .map(match => surnameKey(match[1]) + ' ' + match[2].toLowerCase());
        if (keys.length) matches.push({ keys, start: line.index + token.index, original: token[0] });
      }
      for (const token of line[0].matchAll(narrativeAuthor)) {
        matches.push({ keys: [surnameKey(token[1]) + ' ' + token[2].toLowerCase()], start: line.index + token.index, original: token[0] });
      }
    }
  }
  return matches;
}

function unmatchedFigures(body) {
  const foundCaptions = new Set();
  const mentions = [];
  const category = type => /^fig/i.test(type) ? 'figure' : /^tab/i.test(type) ? 'table' : 'scheme';
  for (const line of body) {
    const caption = captions.exec(line[0]);
    if (caption) foundCaptions.add(category(caption[1]) + ' ' + caption[2].toLowerCase());
    for (const match of line[0].matchAll(figureMentions)) {
      if (caption && match.index < caption[0].length) continue;
      const prefix = category(match[1]) + ' ';
      mentions.push({ keys: idKeys(match[2]).map(key => prefix + key),
        start: line.index + match.index, original: match[0] });
    }
  }
  const missing = new Map();
  for (const mention of mentions) {
    for (const key of mention.keys) {
      if (foundCaptions.has(key) || foundCaptions.has(key.replace(/(\d)[a-z]$/, '$1')) || missing.has(key)) continue;
      missing.set(key, { type: 'figure-missing', key, locations: [mention] });
    }
  }
  return [...missing.values()];
}

export function inspectSubmission(text) {
  const { body, entries, heading, dois } = referenceDocument(text);
  const findings = unmatchedFigures(body);
  const numbered = entries.some(entry => entry.numbered);
  const mentions = citationMentions(body, numbered);
  if (!heading || !entries.length) {
    const first = mentions[0] ?? (!heading ? citationMentions(body, true)[0] : undefined);
    if (first || heading) findings.push({ type: 'reference-list-unreadable', locations: first ? [first] : [] });
  } else if (entries.every(entry => entry.numbered === numbered)) {
    const known = new Map();
    const cited = new Set();
    for (const entry of entries) {
      if (!known.has(entry.key)) known.set(entry.key, []);
      known.get(entry.key).push(entry);
    }
    for (const mention of mentions) {
      for (const key of mention.keys) {
        if (!known.has(key) && !cited.has(key)) findings.push({ type: 'citation-missing', key, locations: [mention] });
        cited.add(key);
      }
    }
    for (const [key, occurrences] of known) {
      if (occurrences.length > 1) findings.push({ type: 'reference-duplicate', key, locations: occurrences });
      if (!cited.has(key)) findings.push({ type: 'reference-unused', locations: occurrences });
    }
  } else {
    findings.push({ type: 'reference-list-unreadable', locations: [heading] });
  }
  for (const [key, locations] of dois) {
    if (locations.length > 1) findings.push({ type: 'doi-duplicate', key, locations });
  }
  return findings.sort((first, second) => (first.locations[0]?.start ?? -1) - (second.locations[0]?.start ?? -1));
}
