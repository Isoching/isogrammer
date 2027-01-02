import { readFileSync } from 'node:fs';
import { words } from '../public/analysis.js';
import { markTechnicalTerms } from './chemical-library.js';

// This is a spelling exclusion list, never a replacement dictionary or a
// measure of chemical equivalence. Do not add all these names to model prompts.
const data = JSON.parse(readFileSync(new URL('../data/chemical-dictionary.json', import.meta.url), 'utf8'));
const names = new Set(data.names);
const formulae = new Set(data.formulae);
const units = new Set(data.units);

// Include a single level of grouped atoms, e.g. Ca(OH)₂ and (NH₄)₂SO₄.
const formula = /(?<![\p{L}\p{N}])(?:[A-Z][a-z]?[0-9₀-₉]{0,2}|\((?:[A-Z][a-z]?[0-9₀-₉]{0,2}){1,8}\)[0-9₀-₉]{1,2}){1,15}(?![\p{L}\p{N}])/gu;
function recognizedFormula(value) {
  if (value.length<2 || /^[A-Z][a-z]$/.test(value)) return false;
  const plain = value.replace(/[₀-₉]/gu, digit=>String(digit.charCodeAt(0)-0x2080));
  const counts = new Map();
  for (const [,group,multiple] of plain.matchAll(/(\([A-Za-z0-9]+\)|[A-Z][a-z]?)(\d*)/g)) {
    for (const [,atom,count] of group.matchAll(/([A-Z][a-z]?)(\d*)/g)) {
      if (count.startsWith('0') || multiple.startsWith('0')) return false;
      counts.set(atom,(counts.get(atom)??0) + Number(multiple||1)*Number(count||1));
    }
  }
  const key = [...counts.keys()].sort().map(atom=>atom+(counts.get(atom)===1?'':counts.get(atom))).join('');
  return formulae.has(key);
}

// Deliberately require a numerical context for a QUDT symbol. Many short
// symbols are also English words. Existing unambiguous unit checks still
// apply in labels, tables and prose with no preceding numerical value.
const quantity = /(?<![\p{L}\p{N}])\d+(?:[.,]\d+)?(?:[eE][+\-−]?\d+)?[ \t\u00a0\u202f]*([A-Za-zµμΩ°%⁻¹²³⁴]+(?:[/·⋅][A-Za-zµμΩ°%⁻¹²³⁴]+)*)(?![\p{L}\p{N}])/gu;

export function scientificSpellingMask(text,tokens=words(text)) {
  const mask = new Uint8Array(text.length);
  const mark = (start,end)=>mask.fill(1,start,end);
  markTechnicalTerms(text,mark);
  for (const m of text.matchAll(quantity)) {
    const unit = m[1].replaceAll('µ','μ').replaceAll('⋅','·');
    if (units.has(unit)) {
      const end = m.index+m[0].length;
      mark(end-unit.length,end);
    }
  }
  for (const m of text.matchAll(formula)) {
    if (recognizedFormula(m[0])) mark(m.index,m.index+m[0].length);
  }
  for (let i=0; i<tokens.length; i++) {
    const first = tokens[i];
    if (first.text.length>46 || !/^[A-Za-z-]+$/.test(first.text)) continue;
    let compound = first.text.toLowerCase();
    let end = names.has(compound) ? i : -1;
    // Keep the longest complete term. Never accept the individual words
    // of a multi-word alias in an unrelated context.
    for (let j=i+1; j<tokens.length && j<i+3; j++) {
      if (tokens[j].end-first.index>46 || !/^[ \t\u00a0]+$/.test(text.slice(tokens[j-1].end,tokens[j].index))) break;
      compound += ' '+tokens[j].text.toLowerCase();
      if (names.has(compound)) end=j;
    }
    if (end >= i) {
      mark(first.index,tokens[end].end);
      i=end;
    }
  }
  // JavaScript offsets and LanguageTool offsets are UTF-16 code units.
  return (start,length)=>mask.subarray(start,start+length).includes(1);
}
