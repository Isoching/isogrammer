import test from 'node:test';
import assert from 'node:assert/strict';
import { annotationGroups, nativeAnnotations } from '../public/word-annotations.js';
import { filterSuggestions } from '../public/analysis.js';
import { styleRuleIssues } from '../src/review.js';

test('Word annotation anchors use the right paragraph and disambiguate repeated phrases', () => {
  const body = 'Results\rFlux increased.\rFlux increased.\r';
  const offset = body.lastIndexOf('Flux');
  const paragraphs = [{ text: 'Results' }, { text: 'Flux increased.' }, { text: 'Flux increased.' }];
  const proposal = { start: 0, original: 'Flux', replacement: 'Solvent flux', category: 'Terminology', message: 'Identify the permeating species.' };
  const groups = annotationGroups(body, paragraphs, { scope: 'selection', offset, text: 'Flux increased.' }, [proposal]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].paragraph, paragraphs[2]);
  assert.equal(groups[0].proposals[0].critique.start, 0);
  assert.equal(groups[0].proposals[0].critique.colorScheme, 'Green');
  assert.deepEqual(annotationGroups(body, paragraphs, { scope: 'selection', offset, text: 'Stale' }, [proposal]), []);
});

test('Word annotations skip unsafe cross-paragraph proposals and group nonoverlapping edits', () => {
  const body = 'in order to compare\rTeh file';
  const proposals = [
    { start: 0, original: 'in order to', replacement: 'to', category: 'Clarity', message: 'Use an infinitive.' },
    { start: 3, original: 'order', replacement: 'sequence', category: 'Style', message: 'Use a more precise word.' },
    { start: 12, original: 'compare\rTeh', replacement: 'compare the', category: 'Clarity', message: 'Improve clarity.' },
    { start: body.indexOf('Teh'), original: 'Teh', replacement: 'The', category: 'Spelling', message: 'Correct the spelling.' }
  ];
  const groups = annotationGroups(body, [{ text: 'in order to compare\r' }, { text: 'Teh file' }], { scope: 'document', text: body }, proposals);
  assert.deepEqual(groups.flatMap(group => group.proposals.map(item => item.issue.original)), ['in order to', 'Teh']);
});

test('native annotation lifecycle replaces only the add-in marks and sends popup actions once', async () => {
  const text = 'in order to compare';
  const snapshot = { scope: 'document', text };
  const original = { id: 'someone-else', delete() { assert.fail('Cannot delete another add-in annotation'); } };
  const marks = [original];
  const handlers = {};
  const event = name => ({ add(fn) { handlers[name] = fn; return {}; } });
  const paragraph = { text, uniqueLocalId: 'p1', getAnnotations() { return { items: [...marks], load() { return this; } }; },
    insertAnnotations({ critiques }) {
      return { value: critiques.map((critique, i) => {
        const item = { id: `ours-${i}`, delete() { marks.splice(marks.indexOf(item), 1); } };
        marks.push(item);
        return item.id;
      }) };
    } };
  const context = { sync: async () => {}, document: { body: { getRange() { return { text, load() {} }; }, paragraphs: { items: [paragraph], load() {} } },
    onAnnotationClicked: event('click'), onAnnotationHovered: event('hover'), onAnnotationPopupAction: event('action'), onAnnotationRemoved: event('remove') } };
  const annotations = nativeAnnotations(action => action(context));
  const actions = [];
  annotations.onAction({ focus: issue => actions.push(issue.original), accept: (_, issue, replacement) => actions.push([issue.original, replacement]) });
  const suggestion = { start: 0, original: 'in order to', replacement: 'to', category: 'Clarity', message: 'Use an infinitive.' };
  assert.equal(await annotations.update(snapshot, [suggestion]), 1);
  handlers.hover({ id: 'ours-0' });
  handlers.action({ id: 'ours-0', action: 'Accept', critiqueSuggestion: 'unexpected text' });
  handlers.action({ id: 'ours-0', action: 'Accept', critiqueSuggestion: 'to' });
  handlers.action({ id: 'ours-0', action: 'Accept', critiqueSuggestion: 'to' });
  assert.deepEqual(actions, ['in order to', ['in order to', 'to']]);
  await annotations.update(null, []);
  assert.deepEqual(marks, [original]);
});

test('personal phrasing and quote preferences control which suggestions appear', () => {
  const text = 'The term “in close proximity to” is quoted. The outlet is in close proximity to the sensor.';
  const edits = styleRuleIssues(text, 'in close proximity to => near');
  assert.equal(edits.length, 2);
  assert.deepEqual(filterSuggestions(text, edits, { excludeQuotes: true }).map(edit => edit.replacement), ['near']);
  assert.equal(filterSuggestions(text, edits, { hiddenGroups: ['voice'] }).length, 0);
});
