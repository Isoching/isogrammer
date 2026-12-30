// Unit symbols also appear without numbers in labels, prose and table headings.
// Use Latin boundaries so that e.g. "5mmol" matches but "molecular" does not.
const symbol = /(?:[kmunpfµμ]?mol|ppm|ppb|ppt|atm|mbar|rpm|psi|kcal|mmHg)/;
const wholeSymbol = new RegExp('^' + symbol.source + '$');
const denominator = /(?:[ \t]*\/[ \t]*[A-Za-zµμ]+[²³]?|[ \t]*%|(?:[ \t]*[·⋅][ \t]*|[ \t]+)[A-Za-zµμ]+(?:⁻[¹²³]|\^?[−-][123]))/;
const unit = new RegExp('(?<![A-Za-zµμ])' + symbol.source +
  '(?![A-Za-zµμ])' + denominator.source + '?', 'gu');

export function isUnitSymbol(word) {
  return wholeSymbol.test(word);
}

function symbols(text) {
  return (text.match(unit) ?? []).map(value => value.replace(/[ \t]/g, '').replaceAll('µ', 'μ')).sort().join('|');
}

export function unitsPreserved(source, edit) {
  return symbols(source) === symbols(edit);
}
