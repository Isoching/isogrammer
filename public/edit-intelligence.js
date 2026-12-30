import { localReview, translationGlossary, words } from './analysis.js';
import { reviewSentences } from './sentence-review.js';

const label = (en, zh) => ({ en, zh });
const isTranslation = mode => mode === 'en-zh' || mode === 'zh-en';
const sectionGoals = {
  abstract: 'State the main finding compactly and keep its scope.',
  introduction: 'Keep prior work, the research gap and the present aim distinct.',
  methods: 'Preserve the order of operations, their purposes and the experimental conditions.',
  results: 'Lead with the observation and keep every comparison tied to its samples.',
  discussion: 'Distinguish observations from proposed explanations and preserve the strength of evidence.',
  supplementary: 'Keep procedural detail and reference labels explicit.',
  response: 'Distinguish the reviewer’s concern from the authors’ response and any changes already made.'
};
const strategies = {
  minimal: label('Light edit', '局部润色'),
  concise: label('More concise', '精简表达'),
  restructure: label('Recast structure', '重组句式')
};
const heavyOpening = /^(?:it (?:can be (?:clearly )?seen|is (?:worth (?:noting|mentioning)|important to note|interesting to note))|it should be (?:noted|mentioned))\b/i;
const figureOpening = /^(?:as (?:shown|illustrated|presented) in |(?:it can be (?:clearly )?seen )?from )?((?:fig(?:ure)?\.?|table|scheme)\s+[A-Z]?\d+[a-z]?)\b/i;
const pointer = /^(?:this (?:improvement|increase|decrease|change|effect|trend|finding|result|observation)|(?:this|it|these|they) (?=is|are|was|were|shows?|suggests?|indicates?|means?|may|could|can|might))\b/i;
const strongClaim = /\b(?:proves?|proved|conclusively|undoubtedly|unprecedented|outstanding|excellent|unequivocally)\b/i;
const sensitive = /\p{N}|[“”"≤≥±]|\b(?:higher|lower|greater|less|more) than\b|\b(?:respectively|whereas|compared with|compared to|(?:increas|decreas|reduc)(?:e[ds]?|ing)|associated with|correlated with|while|when|because|causes?|caused|led to|leads? to|due to|attributed to|suggests?|might|may|could|not|never|no|without|significant(?:ly)?)\b|分别|高于|低于|增加|降低|下降|导致|可能|未能|并非|相关/iu;
const ornate = /\b(?:utili[sz](?:ed?|ing|ation)|aforementioned|endeavou?red|facilitation of|in the context of|noteworthy|elucidation of)\b/i;
const informal = /\b(?:got (?:higher|lower|better|worse)|went (?:up|down)|a (?:lot|bunch) of|pretty (?:high|low|good))\b/i;
const buriedVerb = /\b(?:(?:performed|conducted|carried out|undertook|made)\s+(?:an?\s+|the\s+)?(?:analysis|assessment|comparison|evaluation|measurement|investigation|determination|examination)s?\s+(?:of|between)|(?:was|were)\s+(?:used|employed)\s+for the (?:measurement|determination|assessment|analysis) of)\b/i;
const padding = /\b(?:in the present study|it is well known that|a (?:very )?high degree of|in order to|for the purpose of|due to the fact that|in the case of|as a matter of fact)\b/i;
const indirectChange = /\b(?:result(?:s|ed|ing)? in|led to|leads? to|caused?) an? (?:increase|decrease|reduction|rise|decline|drop|change) in\b/i;
const editorialNoise = /\b(?:delve[sd]? into|pivotal role|underscor(?:es?|ed) the importance of|sheds? light on|a testament to|groundbreaking|remarkabl[ey]|notabl[ey]|intricate interplay|novel insights?)\b/i;

export function inferSection(text) {
  if (/^\s*(?:we thank the reviewer|in response to the reviewer|reviewer [#\d])/i.test(text)) return 'response';
  if (/\b(?:may (?:reflect|arise|result|be due)|can be attributed to|could be explained by|consistent with|these (?:observations|results|findings) suggest)\b/i.test(text)) return 'discussion';
  if (/\b(?:was|were|then|subsequently|we)\s+(?:(?:first|then|subsequently|finally)\s+)?(?:filtered|heated|stirred|rinsed|dried|washed|annealed|centrifuged|synthesi[sz]ed|incubated|immersed|dissolved|prepared|coated|collected)\b/i.test(text)) return 'methods';
  if (/\b(?:higher|lower|greater|smaller) than\b|\b(?:increased|decreased|rose|fell|dropped)\s+(?:from|to|by)\s+\d|\b(?:fig(?:ure)?\.?|table)\s+[a-z]?\d+[a-z]?\s+(?:shows|summari[sz]es|compares)\b/i.test(text)) return 'results';
}

function opening(text) {
  return text.match(/^[A-Za-z]+(?:[ ,]+[A-Za-z]+){2}\b/)?.[0].toLowerCase();
}

function inspect(text, context) {
  const units = reviewSentences(text);
  const previous = context.before && /[.!?]\s*$/.test(context.before) && reviewSentences(context.before).at(-1)?.original;
  const following = context.after && /[.!?]$/.test(text) && context.after.trim();
  const leads = [previous, ...units.map(unit => unit.original), following].map(sentence => sentence && opening(sentence));
  const local = localReview(text);
  const opener = text.match(heavyOpening)?.[0];
  return {
    count: words(text).length,
    sentences: units.length,
    longest: units.reduce((max, unit) => Math.max(max, words(unit.original).length), 0),
    errors: local.filter(issue => ['repeated-word', 'subject-verb-agreement', 'common-typo'].includes(issue.rule)),
    verbose: local.filter(issue => issue.category === 'Clarity'),
    opener, buried: text.match(buriedVerb)?.[0], padding: text.match(padding)?.[0],
    figure: text.match(figureOpening)?.[1],
    pointer: opener ? undefined : text.match(pointer)?.[0]?.trim(),
    claim: text.match(strongClaim)?.[0],
    repeated: leads.find((lead, index) => lead && lead === leads[index + 1])
  };
}

// Only fixed instructions go into the model goal. Matched text is for the display layer.
export function diagnosePassage(text, mode, context = {}) {
  text = text.trim();
  const facts = inspect(text, context);
  const issues = [];
  const goals = [];
  const add = (en, zh, goal) => {
    if (issues.length >= 3) return;
    issues.push(label(en, zh));
    goals.push(goal);
  };
  const risk = sensitive.test(text) || facts.claim || facts.pointer || facts.longest >= 35 || facts.sentences > 1 ? 'high' : 'low';
  if (isTranslation(mode)) {
    return { issues, risk, goal: 'Translate only the selection. Distinguish operating conditions from observations and preserve comparisons.' };
  }
  if (Object.hasOwn(sectionGoals, context.section)) goals.push(sectionGoals[context.section]);
  if (mode === 'paragraph') goals.push('Connect neighbouring sentences without inventing causal links or changing the order of events.');
  const { claim, pointer, opener, figure, repeated } = facts;
  if (claim) add(`Check the evidence for “${claim}”.`, `请核对“${claim}”的证据是否充分。`,
    'Preserve the author’s claim strength. Do not add emphasis.');
  if (pointer) add(`Check what “${pointer}” refers to.`, `请核对“${pointer}”指代的内容。`,
    'Use nearby text only to resolve unambiguous references. Keep the wording if in doubt.');
  if (facts.errors.length) {
    const phrase = facts.errors[0].original;
    add(`Check “${phrase}” for a possible error.`, `“${phrase}”可能有误，请核对。`, 'Check grammar, repetition and spelling.');
  }
  if (opener) add(`“${opener}” delays the main point.`, `“${opener}”让重点出现得较晚。`,
    figure ? 'Remove the introductory wording. Start at least one option with the finding and put the original figure label in parentheses at the end.' : 'Remove unnecessary introductory wording.');
  else if (figure && context.section === 'results') add(`Consider giving the result before ${figure}.`, `可先写结果，再引出 ${figure}。`,
    'Place the figure or table reference after the finding where possible.');
  if (facts.longest >= 35) add(`The longest sentence has ${facts.longest} words.`, `最长一句有 ${facts.longest} 个词，可考虑拆分。`,
    'Separate independent clauses where helpful. Keep qualifications with the claims they modify.');
  if (repeated) add(`An adjacent sentence also opens with “${repeated}”.`, `相邻句也以“${repeated}”开头。`,
    'Vary the opening if the parallel phrasing is unnecessary.');
  if (facts.verbose.length && mode !== 'expand') {
    const phrase = facts.verbose[0].original;
    add(`“${phrase}” could be shorter.`, `“${phrase}”可精简。`, 'Trim redundant phrases without removing detail.');
  }
  if (facts.buried && mode !== 'expand') add('A direct verb could make the action easier to follow.', '可用直接动词交代研究动作。', 
    'Use a precise verb instead of a support verb plus a noun. Keep the same actor and experimental procedure.');
  if (mode === 'academic' && indirectChange.test(text)) add('A direct verb can express the effect more concisely.',
    '可用直接动词说明变化，保留因果关系。', 'Use a direct verb for the effect. Retain the cause, the direction of change, and every condition.');
  if (facts.padding && !facts.verbose.length && mode !== 'expand') add('Check the introductory wording for redundancy.', '检查是否可以删去冗余铺垫。',
    'Trim scaffolding while retaining the purpose and scope of this study.');
  const casual = text.match(informal)?.[0];
  if (casual && ['academic', 'professional'].includes(mode)) {
    add(`“${casual}” sounds conversational.`, `“${casual}”偏口语化。`, 'Prefer descriptive, neutral verbs for changes and comparisons.');
  }
  if (!issues.length) goals.push('Prefer direct wording. Avoid changing precise terms just for variety.');
  return { issues, risk, goal: goals.join(' ') };
}

function difference(original, replacement) {
  const tokens = value => value.match(/[\p{L}\p{N}’'-]+|\s+|[^\s]/gu) ?? [];
  const before = tokens(original);
  const after = tokens(replacement);
  let start = 0;
  let end = 0;
  const limit = Math.min(before.length, after.length);
  while (start < limit && before[start] === after[start]) start++;
  while (start + end < limit && before.at(-end - 1) === after.at(-end - 1)) end++;
  const excerpt = list => {
    const value = list.slice(start, list.length - end).join('').trim().replace(/\s+/g, ' ');
    return value.length > 42 ? value.slice(0, 39).trimEnd() + '…' : value;
  };
  const from = excerpt(before);
  const to = excerpt(after);
  if (from && to) return label(`Replaces “${from}” with “${to}”.`, `将“${from}”改为“${to}”。`);
  if (from) return label(`Removes “${from}”.`, `删去“${from}”。`);
  if (to) return label(`Adds “${to}”.`, `补入“${to}”。`);
  return label('Adjusts spacing.', '调整空格。');
}

function explain(original, text, from, to) {
  if (from.figure && !to.figure && text.includes(from.figure)) return label(
    `Moves ${from.figure} away from the opening to give the finding more prominence.`, `将 ${from.figure} 从句首后移，突出正文信息。`);
  const casual = original.match(informal)?.[0];
  if (casual && !informal.test(text)) return label(`Replaces the conversational phrase “${casual}” with more formal wording.`, `将口语化的“${casual}”换成较正式的表达。`);
  if (from.sentences !== to.sentences) return label(
    `Changes the sentence count from ${from.sentences} to ${to.sentences}.`, `将原文的 ${from.sentences} 句调整为 ${to.sentences} 句。`);
  if (from.opener && !to.opener) return label(`Replaces the “${from.opener}” opening to reach the point sooner.`, `换掉“${from.opener}”开头，更快切入重点。`);
  if (from.repeated && !to.repeated) return label(`Varies the repeated “${from.repeated}” opening.`, `避免与相邻句重复使用“${from.repeated}”开头。`);
  const purpose = text.match(/^To (?:assess|determine|measure|compare|examine|evaluate|test|identify|investigate)\b[^,]{0,80}(?=,)/i);
  if (purpose && original.toLowerCase().indexOf(purpose[0].toLowerCase()) > 0) {
    return label('Moves the purpose to the start of the sentence.', '将目的放在句首。');
  }
  if(from.errors.length>to.errors.length){
    const fixed=from.errors.find(issue=>!to.errors.some(other=>other.original===issue.original));
    if(fixed?.replacement && text.includes(fixed.replacement))
      return label('Corrects “'+fixed.original+'” to “'+fixed.replacement+'”.','将“'+fixed.original+'”修正为“'+fixed.replacement+'”。');
  }
  if (from.buried && !to.buried) return label('Simplifies “'+from.buried+'” to make the action more direct.', '精简“'+from.buried+'”，突出研究动作。');
  if (from.padding && !to.padding && from.count>to.count) return label(
    'Trims “'+from.padding+'” and reduces the word count from '+from.count+' to '+to.count+'.',
    '精简“'+from.padding+'”，从 '+from.count+' 词减至 '+to.count+' 词。');
  const trimmed = from.verbose.find(issue => !text.toLowerCase().includes(issue.original.toLowerCase()));
  if (trimmed && from.count > to.count) return label(
    `Trims “${trimmed.original}” and reduces the word count from ${from.count} to ${to.count}.`,
    `精简“${trimmed.original}”等措辞，从 ${from.count} 词减至 ${to.count} 词。`);
  return difference(original, text);
}

// This orders candidates that have already passed the factual and semantic checks.
// Learned choices only break close calls, even if one strategy was accepted many times.
export function rankEdits(original, options, mode, context = {}, preferences = {}) {
  original = original.trim();
  const candidates = [...new Set(options.filter(value => typeof value === 'string').map(value => value.trim()))]
    .filter(text => text && text !== original);
  if (isTranslation(mode)) {
    const glossary = translationGlossary(original, mode).sort((a, b) => b.length - a.length);
    return candidates.map(text => {
      const term = glossary.find(pair => text.includes(pair.split(' → ')[1]));
      return { text, key: 'minimal', strategy: label('Translation', '翻译'),
        reason: term ? label(`Uses the term pair “${term}”.`, `采用术语对应关系“${term}”。`) : difference(original, text) };
    });
  }
  const from = inspect(original, context);
  const learned = preferences.learned ?? {};
  const weight = key => Number.isFinite(learned[key]) ? Math.max(0, learned[key]) : 0;
  const total = Object.keys(strategies).reduce((sum, key) => sum + weight(key), 0);
  const preferShort = ['shorten', 'concise'].includes(mode) || context.section === 'abstract' || preferences.tone === 'concise';
  const preferStructure = ['rewrite', 'paraphrase', 'clarity', 'paragraph'].includes(mode);
  const lead = opening(original);
  return candidates.map(text => {
    const to = inspect(text, context);
    const saved = from.count - to.count;
    const changedLead = lead !== opening(text);
    const moved = from.sentences !== to.sentences || from.figure && !to.figure ||
      lead && changedLead && text.toLowerCase().includes(lead);
    const sameSubject=original.toLowerCase().match(/^\w+\s+\w+/)?.[0]===text.toLowerCase().match(/^\w+\s+\w+/)?.[0];
    const key = moved ? 'restructure' : saved >= 2 ? 'concise' :
      from.count > 4 && changedLead && !sameSubject ? 'restructure' : 'minimal';
    let score = weight(key) / Math.max(total, 1);
    if (context.preferred === text) score += 1.25;
    // Count unresolved problems. A shorter version with a new error should not win.
    score -= to.errors.length * 6 + to.verbose.length * 2;
    if (to.opener) score -= 3;
    if (to.repeated) score -= 1.5;
    if (to.claim && !from.claim) score -= 5;
    if (to.pointer && !from.pointer) score -= 2;
    if (to.figure && context.section === 'results') score -= 2;
    if (ornate.test(text) && !ornate.test(original)) score -= 2;
    if (mode==='academic' || mode==='professional') {
      if (to.buried) score -= 2;
      if (to.padding && mode!=='expand') score -= 1;
      if (editorialNoise.test(text) && !editorialNoise.test(original)) score -= 4;
      if (preferences.tone==='minimal' && moved) score -= 1.5;
    }
    if (informal.test(text) && ['academic', 'professional'].includes(mode)) score -= 2;
    if (to.longest >= 35) score -= 1.5;
    if (preferStructure && moved) score += 0.75;
    if (mode !== 'expand') score += Math.max(-1, Math.min(1, saved / 6)) * (preferShort ? 2 : 0.5);
    return { text, score, key, strategy: strategies[key], reason: explain(original, text, from, to) };
  }).sort((a, b) => b.score - a.score).map(({ score, ...option }) => option);
}
