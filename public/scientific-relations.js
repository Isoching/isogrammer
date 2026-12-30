// Compare explicit relations on top of identifier checks. An unrecognised
// construction is inconclusive, not proof of equivalent meaning.
const concurrent = /\b(?:while|when|during|after|as (?:the )?(?:pressure|temperature|concentration))\b/i;
const association = /\b(?:associated with|linked to|correlat(?:es?|ed) with|(?:correlation|association) between|coincided with|accompanied by|in parallel with)\b/i;
const cause = /\b(?:caus(?:e[sd]?|ing)|leads? to|led to|leading to|result(?:s|ed|ing)? (?:in|from)|because|due to|owing to|attribut(?:ed|able) to|drives?|drove|driven by|gave rise to|brought about)\b/i;
const intervention = /\b(?:increasing|decreasing|changing|adjusting|raising|lowering) (?:[^.!?;,\r\n]|\.(?=\d)){1,95}?\b(?:raised|increased|reduced|decreased|lowered|elevated|improved) (?:the |an? )?[a-z]/i;
const hasCause = text => cause.test(text) || intervention.test(text) ||
  /\b(?:pressure|temperature|concentration|treatment|coating|modification) (?:increased|decreased|raised|lowered|reduced|improved) (?:the )?(?:membrane |water )?(?:flux|permeance|permeability|rejection|yield|conversion|selectivity)\b/i.test(text);
const tentative = /\b(?:suggests?|suggested|suggesting|indicates?|indicated|indicating|consistent with|may|might|could|possibly|likely)\b/i;
const definitive = /\b(?:proves?|proved|proven|confirms?|confirmed|demonstrates?|demonstrated|establishes|established|conclusively|definitively)\b/i;
const up = /\b(?:increas(?:e[sd]?|ing)|ris(?:e[sn]?|ing)|rose|grew|gain(?:s|ed)?|higher|larger|greater|exceed(?:s|ed)?|raised)\b/i;
const down = /\b(?:decreas(?:e[sd]?|ing)|declin(?:e[sd]?|ing)|fall(?:s|en|ing)?|fell|drop(?:s|ped)?|lower|less|smaller|reduc(?:e[sd]?|tion)|lowered)\b/i;
const trend = text => Number(up.test(text)) - Number(down.test(text));
const comparative = /\b(?:higher|lower|greater|smaller|larger|less|exceed(?:s|ed)?)\b/i;

// Split only at overt clause boundaries. Multiple metrics or conflicting
// directions within the same clause are ambiguous, so skip that binding.
function metricTrends(text) {
  const results = new Map();
  for (const clause of text.split(/[,;，；。]|\.(?!\d)|\b(?:and|but|while|when|whereas|although)\b|而|但/i)) {
    const metrics = clause.match(/\b(?:flux|permeance|permeability|rejection|yield|conversion|selectivity|purity|pressure|temperature)\b/gi);
    if (metrics?.length !== 1) continue;
    const metric = metrics[0].toLowerCase();
    const sign = trend(clause);
    if (sign) results.set(metric, results.has(metric) && results.get(metric) !== sign ? 0 : sign);
  }
  return results;
}

function changeRoles(text) {
  const roles = new Map();
  const normalized = text.replace(/\b(?:rise|increase|decrease|gain|decline|drop|reduction|fall) of\b/gi, 'by')
    .replace(/\b(\d+(?:\.\d+)?)\s*%\s+(?:rise|increase|decrease|gain|decline|drop|reduction|fall)\b/gi, 'by $1%')
    .replace(/\breached\b/gi, 'to');
  for (const match of normalized.matchAll(/\b(from|by|to)\s+(?:approximately |about )?([+-]?\d+(?:\.\d+)?)/gi)) {
    const [, role, value] = match;
    // The same numeral may independently be both a condition and a result.
    roles.set(value, roles.has(value) ? null : role.toLowerCase());
  }
  return roles;
}

// Keep same-unit measurements bound to their samples, even when an entire
// pair changes position. Ignore operating conditions and unit exponents.
function pairedReadings(text) {
  const values = [...text.matchAll(/(?<![\w⁻−-])\d+(?:\.\d+)?\s*(%|GPU\b|Barrer\b|[µμm]?L\b|ppm\b|bar\b|[mkM]?Pa\b|°[CF]|K\b)?/g)];
  const groups = new Map();
  for (const match of values) {
    const unit = match[1] ?? '';
    if (!groups.has(unit)) groups.set(unit, []);
    groups.get(unit).push(match);
  }
  const pairs = [...groups.values()].filter(group => group.length === 2);
  if (pairs.length === 1) return pairs[0];
  // In lists the unit may be given only after the second number.
  if (values.length === 2 && !values[0][1] && /^\s*(?:and|vs\.?|or|和|与|及|、)\s*$/i.test(
    text.slice(values[0].index + values[0][0].length, values[1].index))) return values;
}

function sampleLabels(text) {
  const kinds = /\b(?:uncoated|coated|untreated|treated|unmodified|modified|pristine|control|experimental|bare|reference)\b(?=\s+(?:membranes?|samples?|films?|catalysts?|specimens?|groups?|and|vs|or)\b|,)/gi;
  const labels = Array.from(text.matchAll(kinds), match => ({ name: match[0].toLowerCase(), index: match.index }));
  if (labels.length) return labels;
  const named = /\b(?:[Mm]embranes?|[Ss]amples?|[Cc]atalysts?|[Ss]pecimens?|[Gg]roups?)\s+([A-Z]\d*)\b(?:\s+(?:and|vs\.?|or)\s+([A-Z]\d*)\b)?/g;
  for (const match of text.matchAll(named)) {
    labels.push({ name: match[1], index: match.index });
    if (match[2]) labels.push({ name: match[2], index: match.index + match[0].lastIndexOf(match[2]) });
  }
  return labels;
}

// For lists and direct comparisons, order of mention establishes the binding.
// "Compared with B, A ..." puts the baseline first, reversing this order.
function samplePair(text) {
  const samples = sampleLabels(text);
  if (samples.length !== 2) return;
  const [first, second] = samples;
  if (first.name === second.name) return;
  const fronted = /\b(?:compared (?:with|to)|in comparison (?:with|to)|relative to|unlike)\s+(?:the )?$/i.test(text.slice(0, first.index)) &&
    /[,，]/.test(text.slice(first.index, second.index));
  const reverse = (first.name > second.name) !== fronted;
  const readings = pairedReadings(text);
  const values = readings?.map(match => parseFloat(match[0]));
  // A number cited immediately after the baseline stays with that baseline.
  if (values && reverse !== (fronted && readings[0].index < second.index)) values.reverse();
  return { key: [first.name, second.name].sort().join('|'), reverse, values };
}

export function scientificRelationsPreserved(original, replacement) {
  if ((association.test(original) || concurrent.test(original)) && !hasCause(original) && hasCause(replacement)) return false;
  // A rewrite can also weaken a causal finding into an association.
  if (association.test(replacement) && !hasCause(replacement) && hasCause(original)) return false;
  if (tentative.test(original) && !definitive.test(original) && definitive.test(replacement)) return false;

  const first = samplePair(original);
  const second = samplePair(replacement);
  const samePair = first && first.key === second?.key;
  if (samePair && first.values && second.values && first.values.some((value, i) => value !== second.values[i])) return false;
  const before = trend(original);
  const after = trend(replacement);
  const flip = samePair && first.reverse !== second.reverse && comparative.test(original) && comparative.test(replacement);
  if (before && after && before !== (flip ? -after : after)) return false;
  if (!flip) {
    const edited = metricTrends(replacement);
    for (const [metric, sign] of metricTrends(original)) {
      if (sign && sign === -edited.get(metric)) return false;
    }
  }
  if (up.test(original) || down.test(original) || /\bfrom\s+\d/i.test(original)) {
    const edited = changeRoles(replacement);
    for (const [value, role] of changeRoles(original)) {
      if (role && edited.get(value) && edited.get(value) !== role) return false;
    }
  }
  return true;
}

// Map a small set of unambiguous Chinese cues to the same checks in either
// translation direction. Unmatched vocabulary is deliberately left intact.
function normaliseTranslation(text) {
  return text.replace(/未涂覆膜|未涂层膜/g, ' uncoated membrane ').replace(/涂层膜|涂覆膜/g, ' coated membrane ')
    .replace(/未处理膜/g, ' untreated membrane ').replace(/未改性膜/g, ' unmodified membrane ')
    .replace(/改性膜/g, ' modified membrane ').replace(/原始膜/g, ' pristine membrane ')
    .replace(/通量/g, ' flux ').replace(/截留率/g, ' rejection ').replace(/渗透系数/g, ' permeance ')
    .replace(/高于|大于/g, ' higher than ').replace(/低于|小于/g, ' lower than ')
    .replace(/增加|增长|升高|提高|上升|增(?=[至到])/g, ' increase ').replace(/下降|减少|降低|减小|降(?=[至到])/g, ' decrease ')
    .replace(/[从由](?=\s*\d)/g, ' from ').replace(/[至到](?=\s*\d)/g, ' to ')
    .replace(/\b(increase|decrease)\s*了?\s*(?=\d+(?:\.\d+)?\s*%)/g, '$1 by ')
    .replace(/相关|伴随|同时|之后|当/g, ' associated with ').replace(/导致|引起|造成|归因于/g, ' caused ')
    .replace(/提示|可能|或许/g, ' suggests ').replace(/证明|证实|确证/g, ' proves ');
}

const negatedChange = /(?:\b(?:no|not|never|cannot)\s+(?:significant(?:ly)? |substantial(?:ly)? |an? )?|(?:未|不|没有|无)(?:发生|出现)?(?:显著|明显)?\s*)\b(?:increas(?:e[sd]?|ing)|decreas(?:e[sd]?|ing)|rise|fall|decline|drop|reduction|higher|lower)\b/i;

export function translationRelationsPreserved(original, replacement) {
  const source = normaliseTranslation(original);
  const candidate = normaliseTranslation(replacement);
  if (trend(source) && trend(candidate) && negatedChange.test(source) !== negatedChange.test(candidate)) return false;
  return scientificRelationsPreserved(source, candidate);
}
