import {localReview} from '../public/analysis.js';

export function checkEdits(text, issues) {
  const corrections = { 'i is':'am', 'i are':'am', 'i has':'have', 'i does':'do', 'you is':'are', 'you has':'have', 'you was':'were',
    'we is':'are', 'we was':'were', 'we has':'have', 'we does':'do', 'they is':'are', 'they was':'were', 'they has':'have',
    'they does':'do', 'he are':'is', 'he have':'has', 'he do':'does', 'she are':'is', 'she have':'has', 'she do':'does',
    'it are':'is', 'it have':'has', 'it do':'does' };
  for (const match of text.matchAll(/(?:^|[.!?]\s+)(I|you|we|they|he|she|it) (is|are|has|does|was|have|do)\b/gim)) {
    const replacement = corrections[(match[1] + ' ' + match[2]).toLowerCase()];
    if (replacement) issues.push({ start:match.index+match[0].length-match[2].length, original:match[2], replacement });
  }
  issues.sort((a,b)=>a.start-b.start);
  let cursor = 0, result = '';
  const notes = [];
  for (const { start, original, replacement } of issues) {
    if (!replacement || start < cursor || text.slice(start, start + original.length) !== original) continue;
    notes.push(original + ' → ' + replacement);
    result += text.slice(cursor, start) + replacement;
    cursor = start + original.length;
  }
  return { result: notes.length ? result + text.slice(cursor) : '', notes, route: 'local' };
}

export function basicCorrections(source) {
  const fixes=localReview(source).filter(item=>['common-typo','repeated-word','subject-verb-agreement'].includes(item.rule) &&
    item.replacement && !/^[A-Z]{2,}$/.test(item.original) &&
    (item.rule!=='repeated-word' || /^(the|an?|in|at|of|to|and|or|from|for|with)$/i.test(item.replacement)));
  return checkEdits(source,fixes);
}
