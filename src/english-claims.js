import { unitsPreserved } from './scientific-units.js';

// These checks run on English edits only. They are deliberately independent
// of the model's verdict, and do not attempt to interpret ambiguous clauses.
const metrics = /\b(?:flux|permeance|permeability|rejection|retention|yield|conversion|selectivity|purity|pressure|temperature|concentration|recovery|porosity|thickness|resistance|conductivity|efficiency|capacity|accuracy|precision|recall|sensitivity|specificity|survival|mortality|uptake|viscosity|density|solubility|diffusivity|stability|strength|mass|volume|diameter|size)\b/gi;
const scalar = /(?<![\w.])(?:[<>≤≥±≈~]=?\s*)?[+−-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?(?:\s*(?:%|°[CFK]|[kMGmunμµ]?Pa\b|bar\b|Barrer\b|GPU\b|atm\b|[kmunμµ]?mol\b|[kmunμµ]?g\b|[kcmμµn]?m\b|[mμµ]?L\b|[mμµ]?M\b|[mμµ]?s\b|h\b|min\b|K\b|rpm\b|ppm\b|ppb\b|Hz\b|V\b|mA\b)(?:\s*\/\s*[A-Za-zµμ]+[²³]?)?)?/g;
const statistics = /\b(?:p(?:[\s-]?value)?|q(?:[\s-]?value)?|r[²2]?|n|t|f|z|OR|HR|RR)\s*(?:<=|>=|=|<|>|≤|≥|≈)\s*[+−-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?%?/gi;
const negative = /\b(?:no|not|never|neither|without|cannot|failed to|didn't|doesn't|wasn't|weren't)\b/i;
const qualified = /\b(?:may|might|could|likely|possibly|perhaps|suggest(?:s|ed|ing)?|appear(?:s|ed)? to|consistent with)\b/i;
const terms = [
  ['statistical significance', /\b(?:non-?)?significan(?:t(?:ly)?|ce)\b/gi],
  ['statistical qualification', /\bstatistically\b/gi],
  ['percentage points', /\bpercentage[- ]points?\b/gi],
  ['uncertainty notation', /±|\b(?:confidence intervals?|standard deviations?|standard errors?|CI|SD|SEM)\b/g],
  ['scope', /\b(?:only|at least|at most|up to|more than|less than|fewer than|no more than|a subset of)\b/gi]
];
const canonical = s => s.replace(/\s+/g,'').replaceAll('µ','μ');
const signature = (s, pattern, normalize=canonical) => (s.match(pattern)??[]).map(normalize).sort().join('|');
const counted = (text, pattern) => (text.match(pattern)??[]).length;

// Repeating an analysis is not necessarily repeating an experiment. Restrict
// the test to quantified nouns so "the pump runs" is not treated as a count.
const repeats = /\b(?:both|all|several|multiple|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(?:(?:independent|experimental|separate|consecutive|replicate|technical|parallel)\s+)*(runs|trials|replicates|batches|experiments|analyses)\b/gi;
const repeatedObjects = text => Array.from(text.matchAll(repeats), match=>match[0].toLowerCase().replace(/\s+/g,' ')).sort().join('|');

function metricFacts(text) {
  const facts=new Map();
  function record(metric,clause,values) {
    metric=metric.toLowerCase();
    // A repeated metric with multiple conditions needs semantic review.
    facts.set(metric,facts.has(metric)?null:{
      count:values.length, values:values.map(value=>canonical(value).replace(/(\d)[^\d]*$/,'$1')).sort().join('|'),
      negative:negative.test(clause), qualified:qualified.test(clause)
    });
  }
  const clean=text.replace(/\b(?:Fig(?:ure)?\.?|Table|Eq\.?|Scheme)\s+[A-Z]?\d+[a-z]?|\[\d+(?:\s*[,–-]\s*\d+)*\]/gi,' ')
    .replace(statistics,' ');
  for(const part of clean.split(/[;\n]|\.(?=\s+[A-Z]|$)|\b(?:but|while|whereas|although)\b/i)){
    const labels=part.match(metrics)??[], readings=part.match(scalar)??[];
    if(labels.length===2 && readings.length===2 && /\brespectively\b/i.test(part)){
      labels.forEach((label,i)=>record(label,part,[readings[i]]));
      continue;
    }
    for(const clause of part.split(/\band\b|,(?!\d)/i)) {
      const names=clause.match(metrics)??[];
      if(names.length===1)record(names[0],clause,clause.match(scalar)??[]);
    }
  }
  return facts;
}

// Context may guide tense and reference, but a neighbouring method, name or
// instrument must not become a new assertion in the target sentence.
export function copiesNearbyDetail(source,edit,context) {
  const neighbours=[context?.before,context?.after,context?.heading].filter(Boolean);
  if (!neighbours.length)return false;
  if (neighbours.some(value=>value.length>=12 && edit.includes(value) && !source.includes(value)))return true;
  const content=text=>(text.match(/\b(?:[A-Z]{2,}|[A-Z][a-z]{3,}|[a-z]{6,})\b/g)??[])
    .map(token=>token.toLowerCase()).filter(token=>!/^(?:a|the|these|those|where|there|while|under|until|about|before|during|after|between|through|although|because|however|therefore|whereas|instead|without|within|further|following|despite|rather|according|respectively|should|would|could|using|based|being|which|their|other|thus|with|they|this|that|from)$/.test(token));
  const before=new Set(source.toLowerCase().match(/[a-z]+/g)??[]);
  const nearby=new Set(content(neighbours.join(' ')));
  return content(edit).some(token=>nearby.has(token)&&!before.has(token));
}

// Agreement fixes should preserve an explicit countable subject. Check only
// the same noun in subject position, allowing an unrelated change in syntax.
const subject = /^(?:the|these|those|this|that|a)\s+(sample|result|measurement|membrane|catalyst)(s?)\s+(?:was|were|is|are|has|have)\b/i;
export function claimConflict(source,edit) {
  if(!unitsPreserved(source, edit))return 'unit symbols';
  if(!/[a-z]{2}/i.test(source)||/[\u3400-\u9fff]/u.test(source))return;
  if(repeatedObjects(source)!==repeatedObjects(edit))return 'what was repeated';
  if(/\b(?:remained|stayed|continued to be) (?:above|below)\b/i.test(edit) &&
     !/\b(?:remain(?:s|ed)?|stay(?:s|ed)?|continued|consistently|throughout|always|persistently)\b/i.test(source))
    return 'duration of the observation';
  const from = subject.exec(source.trim()), to = subject.exec(edit.trim());
  if (from && to && from[1].toLowerCase() === to[1].toLowerCase() && from[2].length !== to[2].length)
    return 'singular or plural subject';
  // A writing template is not evidence. Reject newly inserted prompts to fill
  // in a method, value or citation, even when no numerical value has changed.
  const slots=/\[[^\]\r\n]{1,180}\]|\{\{?[^{}\r\n]{1,180}\}\}?|<[\w -]{1,60}>|\b(?:TBD|TODO|FIXME|XXX+)\b/gi;
  if(signature(source,slots)!==signature(edit,slots))return 'placeholders and citations';
  if(signature(source,scalar)!==signature(edit,scalar))return 'values and units';
  const stat=s=>canonical(s).toLowerCase().replace(/([pq])-?value/,'$1');
  if(signature(source,statistics,stat)!==signature(edit,statistics,stat))return 'statistical comparisons';
  for(const [reason,pattern] of terms){
    if(counted(source,pattern)!==counted(edit,pattern))return reason;
  }
  if(/\bnon-?significant\b/i.test(source)!==/\bnon-?significant\b/i.test(edit))return 'statistical significance';
  const quantifiers=/\b(?:all|each|every|some|most|both|none|few|many|several|only|always|never|sometimes|often|at least|at most|up to|more than|less than|fewer than)\b/gi;
  if(signature(source.toLowerCase(),quantifiers)!==signature(edit.toLowerCase(),quantifiers))return 'scope';
  if(qualified.test(source)&&!qualified.test(edit))return 'level of certainty';
  if(negative.test(source)!==negative.test(edit))return 'negation';
  const original=metricFacts(source), after=metricFacts(edit);
  for(const [name,before] of original) {
    const next=after.get(name);
    if(!before||!next)continue;
    // A single metric can have several legitimate readings for different samples.
    // Require evidence of reassignment to a second named metric.
    if(before.count===next.count && before.values!==next.values && [...original].some(([other,fact])=>
        other!==name && fact?.values===next.values && after.get(other) && after.get(other).values!==fact.values))
      return 'which metric each value describes';
    if(before.negative!==next.negative || before.qualified!==next.qualified)return 'which claim is qualified or negated';
  }
}
