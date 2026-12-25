import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectConsistency, inspectSubmission } from '../public/manuscript-checks.js';

test('manuscript consistency reports evidence at literal offsets in the document', () => {
  const text = 'MTC increased. Mass transfer coefficient (MTC) was measured.\rMean transfer coefficient (MTC) was reported.\n' +
    'The color varied with the colour standard. The temperature was 30 °C; the outlet temperature was 300 K. ' +
    'Molecular weight cut-off (MWCO) was recorded. Mean water capacity output (MWCO) was calculated.';
  const findings = inspectConsistency(text);
  assert.equal(findings.length, 5);
  assert.deepEqual(findings.filter(item => item.type === 'abbreviation-conflict').map(item => item.key), ['MTC', 'MWCO']);
  assert.deepEqual(findings.find(item => item.type === 'unit-variants').locations.map(item => item.original), ['30 °C', '300 K']);
  for (const { locations } of findings) {
    for (const { start, original } of locations) assert.equal(text.slice(start, start + original.length), original);
  }
  assert.deepEqual(inspectConsistency('The temperature was 25 °C. The pressure was 1 atm. The temperature was 30 °C.'), []);
});

test('submission check compares reference ranges, captions, and repeated DOIs offline', () => {
  const text = 'See Figs. 1–3 and Table S2 for [1, 3–4].\nFigure 1: Results\nFigure 2. Method\nTable S2: Samples\n' +
    'References\n[1] Example. https://doi.org/10.1234/example.\n[2] Unused. DOI: 10.1234/EXAMPLE\n[3] Third entry.';
  const findings = inspectSubmission(text);
  assert.deepEqual(findings.map(item => item.type), ['figure-missing', 'citation-missing', 'doi-duplicate', 'reference-unused']);
  assert.equal(findings[0].key, 'figure 3');
  assert.equal(findings[1].key, '4');
  for (const { locations } of findings) {
    for (const { start, original } of locations) assert.equal(text.slice(start, start + original.length), original);
  }
});

test('submission check follows author–year citations and keeps year suffixes distinct', () => {
  const text = 'Norman (2013) and results reported elsewhere (Smith et al., 2020a; Lee, 2022).\nWorks Cited\n' +
    'Norman, D. (2013). Example book.\nSmith, J. (2020a). First paper.\nSmith, J. (2020b). Second paper.';
  const findings = inspectSubmission(text);
  assert.deepEqual(findings.map(item => item.type), ['citation-missing', 'reference-unused']);
  assert.equal(findings[0].key, 'lee 2022');
  assert.match(findings[1].locations[0].label, /2020b/);
  assert.deepEqual(inspectSubmission('The number is shown in [4].\nReferences\n[4] A real source.'), []);
});
