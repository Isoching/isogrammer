import test from 'node:test';
import assert from 'node:assert/strict';
import { previewDocument, wordDocument } from '../public/document.js';
import { passageContextFor, sectionHeading } from '../public/passage-context.js';

test('selection context follows the exact occurrence and excludes neighbouring sections', async () => {
  const value = 'Methods\nThis changed.\n3. Results\n3.2 Membrane performance\nPermeance rose. This changed. Rejection was stable.\nDiscussion\nAn interpretation.';
  const selectionStart = value.lastIndexOf('This changed.');
  const input = { value, selectionStart, selectionEnd: selectionStart + 'This changed.'.length };
  const host = previewDocument(input);
  const { snapshot, issue } = await host.passage();
  assert.deepEqual(await host.passageContext(snapshot, issue), {
    before: 'Permeance rose.', after: 'Rejection was stable.', heading: '3.2 Membrane performance', section: 'results'
  });
  input.selectionStart = value.indexOf('This changed.');
  input.selectionEnd = input.selectionStart + issue.original.length;
  assert.deepEqual(await host.passageContext(snapshot, issue), {});
});

test('a cursor in a paragraph gives the surrounding sentences, only while still in that sentence', async () => {
  const value = '材料与方法\nThe sample was dried. We measured flux. We then repeated the test.';
  const input = { value, selectionStart: value.indexOf('flux'), selectionEnd: value.indexOf('flux') };
  const host = previewDocument(input);
  const { snapshot, issue } = await host.passage();
  assert.deepEqual(await host.passageContext(snapshot, issue), {
    before: 'The sample was dried.', after: 'We then repeated the test.', section: 'methods', heading: '材料与方法'
  });
  input.selectionStart = input.selectionEnd = value.indexOf('sample');
  assert.deepEqual(await host.passageContext(snapshot, issue), {});
});

test('paragraph selections stay within Word cell boundaries and ignore stale or non-body offsets', () => {
  const original = 'First line.\rNext line.';
  const text = 'Other cell.\r\u0007Here. ' + original + ' After.\r\u0007Other cell.';
  const snapshot = { scope: 'selection', offset: text.indexOf(original), text: original };
  const issue = { original, start: 0 };
  assert.deepEqual(passageContextFor(text, snapshot, issue), { before: 'Here.', after: 'After.', section: 'unknown', heading: '' });
  for (const offset of [null, -1, snapshot.offset - 1]) assert.deepEqual(passageContextFor(text, { ...snapshot, offset }, issue), {});
  assert.deepEqual(passageContextFor(text, snapshot, { ...issue, start: 1 }), {});
  assert.deepEqual(passageContextFor(text, { ...snapshot, text, offset: 0 }, { start: 0, original: text }), {});
});

test('context is bounded without cutting surrogate pairs and a distant section is still recognised', () => {
  const lead = 'Abstract\r😀' + 'a'.repeat(499);
  const body = lead + 'Target' + 'b'.repeat(499) + '😀\rReferences';
  const info = passageContextFor(body, { scope: 'selection', text: 'Target', offset: lead.length }, { original: 'Target', start: 0 });
  assert.deepEqual(info, { before: 'a'.repeat(499), after: 'b'.repeat(499), heading: 'Abstract', section: 'abstract' });
  assert.equal(sectionHeading('4.1. Results and discussion'), 'discussion');
  assert.equal(sectionHeading('Response to the reviewers'), 'response');
  assert.equal(sectionHeading('Results obtained at 25 °C.'), undefined);
});

test('a value with decimal places is not a numbered subheading', () => {
  const body = 'Results\r14.2 L m⁻² h⁻¹ bar⁻¹\rThis was higher.\rReferences\rUnrelated.';
  const original = 'This was higher.';
  const snapshot = { scope: 'selection', text: original, offset: body.indexOf(original) };
  assert.deepEqual(passageContextFor(body, snapshot, { original, start: 0 }), {
    before: '14.2 L m⁻² h⁻¹ bar⁻¹', after: '', heading: 'Results', section: 'results'
  });
});

test('the Word host checks the body prefix before returning context, with a safe fallback', async () => {
  const load = function () { return this; };
  const passage = { text: 'This improved.', load, getRange() { return this; } };
  const prefix = { text: 'Results\rFlux rose. ', load };
  const body = { text: prefix.text + passage.text + '\rDiscussion\rWhy?', load,
    getRange() { return this; }, expandToOrNullObject() { return prefix; } };
  const context = { document: { body, getSelection: () => passage }, async sync() {} };
  const previous = globalThis.window;
  try {
    globalThis.window = { Word: { run: callback => callback(context) },
      Office: { context: { document: {}, requirements: { isSetSupported: () => false } } } };
    const host = wordDocument();
    const { snapshot, issue } = await host.passage();
    assert.deepEqual(await host.passageContext(snapshot, issue), { before: 'Flux rose.', after: '', heading: 'Results', section: 'results' });
    prefix.isNullObject = true;
    assert.deepEqual(await host.passageContext(snapshot, issue), {});
    context.sync = async () => { throw new Error('Unavailable'); };
    assert.deepEqual(await host.passageContext(snapshot, issue), {});
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});
