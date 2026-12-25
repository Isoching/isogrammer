import { isActionableReview, reviewReplacements, sentences } from './analysis.js';

// Keep Word paragraph and cell boundaries, and keep common paper references inside their sentence.
const boundary = /[^\u0000-\u0008\u000a-\u001f\ufffc]+/g;
const abbreviation = /\b(?:Fig(?:s)?|Eq(?:s)?|Ref(?:s)?|No|Dr|Prof|vs|e\.g|i\.e|et al)\.(?=\s*\S)/gi;

export function reviewSentences(text) {
  return [...text.matchAll(boundary)].flatMap(line => {
    const masked = line[0].replace(abbreviation, match => match.replaceAll('.', '·'));
    return sentences(masked).flatMap(({ text: segment, index }) => {
      const original = line[0].slice(index, index + segment.length);
      const trimmed = original.trim();
      return /[\p{L}\p{N}]/u.test(trimmed) ? [{ start: line.index + index + original.indexOf(trimmed), original: trimmed }] : [];
    });
  });
}

export function reviewBatches(text, maxLength, maxSentences = Infinity) {
  const batches = [];
  let batch;
  function flush() {
    if (batch) batches.push({ offset: batch.start, text: text.slice(batch.start, batch.end), count: batch.count });
    batch = undefined;
  }
  for (const unit of reviewSentences(text)) {
    const end = unit.start + unit.original.length;
    if (batch && (end - batch.start > maxLength || batch.count >= maxSentences)) flush();
    let start = unit.start;
    if (unit.original.length > maxLength) {
      // Preserve every part of an exceptionally long sentence within transport limits.
      while (end - start > maxLength) {
        const hardEnd = start + maxLength;
        const space = text.lastIndexOf(' ', hardEnd - 1) + 1;
        const cut = space > start + maxLength / 2 ? space : hardEnd;
        batches.push({ offset: start, text: text.slice(start, cut), count: 1 });
        start = cut;
      }
    }
    batch = { start: batch?.start ?? start, end, count: (batch?.count ?? 0) + 1 };
  }
  flush();
  return batches;
}

function patchSentence(sentence, edits) {
  let next = sentence.start;
  const parts = [];
  const applied = [];
  for (const edit of edits) {
    if (edit.start < next) continue;
    parts.push(sentence.original.slice(next - sentence.start, edit.start - sentence.start), edit.replacement);
    applied.push(edit);
    next = edit.start + edit.original.length;
  }
  parts.push(sentence.original.slice(next - sentence.start));
  return { replacement: parts.join(''), applied };
}

export function groupSentenceSuggestions(text, issues, units = reviewSentences(text)) {
  const ordered = [...issues].sort((a, b) => a.start - b.start || b.original.length - a.original.length);
  const output = [];
  let pointer = 0;
  for (const [index, unit] of units.entries()) {
    const end = unit.start + unit.original.length;
    const matches = [];
    while (pointer < ordered.length && ordered[pointer].start < end) {
      const issue = ordered[pointer++];
      if (isActionableReview(issue) && issue.start >= unit.start && issue.start + issue.original.length <= end &&
          text.slice(issue.start, issue.start + issue.original.length) === issue.original) {
        matches.push({ ...issue, replacement: reviewReplacements(issue)[0] });
      }
    }
    if (!matches.length) continue;
    const model = matches.find(issue => issue.rule === 'sentence-model' && issue.start === unit.start && issue.original === unit.original);
    const local = matches.filter(issue => issue !== model);
    const choices = new Map();
    function addChoice(edits) {
      const { replacement, applied } = patchSentence(unit, edits);
      if (replacement === unit.original || choices.has(replacement)) return;
      const messages = [...new Set(applied.map(issue => issue.message))];
      choices.set(replacement, { replacement, messages, category: applied[0].category, source: applied[0].source });
    }
    if (model) addChoice([model]);
    addChoice(local);
    for (const edit of local) {
      for (const alternate of reviewReplacements(edit)) addChoice([{ ...edit, replacement: alternate }]);
    }
    const primary = choices.values().next().value;
    if (!primary) continue;
    output.push({ ...unit, sentenceNumber: index + 1, categories: [...new Set(matches.map(issue => issue.category))],
      category: primary.category, source: primary.source, rule: 'sentence', replacement: primary.replacement,
      alternatives: [...choices.keys()], changes: [...choices.values()], message: primary.messages.join(' '), messages: primary.messages,
      spelling: local.find(issue => issue.category === 'Spelling' && /^[\p{L}’'\-]+$/u.test(issue.original))?.original });
  }
  return output;
}
