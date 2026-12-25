import { matchCase } from './analysis.js';
import { reviewSentences } from './sentence-review.js';

const verbForms = [
  ['measure', 'measured'], ['record', 'recorded'], ['collect', 'collected'], ['analyse', 'analysed'], ['analyze', 'analyzed'],
  ['compare', 'compared'], ['test', 'tested'], ['observe', 'observed'], ['prepare', 'prepared'], ['heat', 'heated'],
  ['cool', 'cooled'], ['transfer', 'transferred'], ['place', 'placed'], ['add', 'added'], ['remove', 'removed'],
  ['calculate', 'calculated'], ['estimate', 'estimated'], ['obtain', 'obtained'], ['perform', 'performed'],
  ['conduct', 'conducted'], ['repeat', 'repeated'], ['mix', 'mixed', 'mixes'], ['wash', 'washed', 'washes'],
  ['use', 'used'], ['select', 'selected'], ['label', 'labelled'], ['label', 'labeled'],
  ['take', 'took', 'takes', 'taken'], ['hold', 'held'], ['set', 'set', 'sets'],
  ['run', 'ran', 'runs', 'run'], ['study', 'studied', 'studies'], ['sample', 'sampled'], ['find', 'found'],
  ['show', 'showed', 'shows', 'shown'], ['report', 'reported'], ['identify', 'identified', 'identifies'],
  ['examine', 'examined'], ['monitor', 'monitored'], ['adjust', 'adjusted'], ['calibrate', 'calibrated'],
  ['increase', 'increased'], ['decrease', 'decreased']
];
const present = new Map();
const past = new Map();
const participles = new Set();
for (const [base, previous, third = base + 's', participle = previous] of verbForms) {
  const form = { base, previous, third, same: base === previous };
  present.set(base, form);
  present.set(third, form);
  past.set(previous, form);
  participles.add(participle);
}

const day = '(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)';
const pastMarker = '(?:yesterday|last (?:night|week|month|year|' + day + ')|previously|\\d+ (?:days?|weeks?|months?|years?) ago)';
const futureMarker = '(?:tomorrow|next (?:week|month|year|' + day + '))';
const continuation = '(?:then|subsequently|next|finally|afterward|afterwards)';
const prefix = new RegExp('^(?:' + pastMarker + '|' + futureMarker + '|' + continuation + '|in (?:19|20)\\d{2})(?:,?\\s+)', 'i');
const reportingHeading = /^(?:\d+(?:\.\d+)*\.?\s+)?(?:(?:materials and |experimental )?methods|experimental (?:section|procedure)|results)\s*:?\s*$/i;
const sectionHeading = /^(?:\d+(?:\.\d+)*\.?\s+)?(?:abstract|introduction|discussion|results and discussion|conclusion(?:s)?|acknowledg(?:e)?ments|references|bibliography|supplementary information)\s*:?\s*$/i;
const subject = /^(?:I|we|they|the (?:[a-z-]+ ){0,5}?(?:team|researchers|authors|samples?|solutions?|membranes?|specimens?|reactors?|films?|controls?|cells?|materials?|mixtures?|runs?|tests?|experiments?|measurements?)|(?:these|those|this) (?:samples?|solutions?|membranes?|specimens?|films?|runs?|tests?))\s+/i;
const bridge = new RegExp('^(?<bridge>' + pastMarker + '|' + futureMarker + '|' + continuation + ')\\s+', 'i');
const passive = /^(?<verb>is|are|am|was|were|will be)\s+(?:(?:then|subsequently|previously|first|finally)\s+)?(?<participle>[a-z]+)\b/i;
const active = /^(?<verb>(?:will )?[a-z]+)\b/i;
const coordinated = /(?:,\s*|\s+)(?:and|but)\s+(?:then\s+)?(?<verb>[a-z]+)\b/gi;
const isPast = new RegExp('^' + pastMarker + '$', 'i');
const isFuture = new RegExp('^' + futureMarker + '$', 'i');
const isContinuation = new RegExp('^' + continuation + '$', 'i');
const deliberateShift = /\b(?:now|today|currently|in general|typically|always|routinely|usually|every (?:day|week|month|year))\b/i;
const isPlural = actor => /^(?:we|they|these |those )/.test(actor) || /s$/.test(actor);

function finiteVerb(value) {
  const verb = value.toLowerCase();
  if (verb.startsWith('will ')) {
    const form = present.get(verb.slice(5));
    return form?.base === verb.slice(5) ? { form, tense: 'future' } : null;
  }
  const previous = past.get(verb);
  if (previous && !previous.same) return { form: previous, tense: 'past' };
  const current = present.get(verb);
  if (current && (!current.same || verb === current.third)) return { form: current, tense: 'present' };
  return null;
}

function readEvent(unit) {
  if (/["“”‘’]/.test(unit.original)) return null;
  const initial = prefix.exec(unit.original)?.[0] ?? '';
  const who = subject.exec(unit.original.slice(initial.length));
  if (!who) return null;
  const rest = unit.original.slice(initial.length + who[0].length);
  const between = bridge.exec(rest)?.[0] ?? '';
  const clause = rest.slice(between.length);
  const passiveMatch = passive.exec(clause);
  const match = passiveMatch && participles.has(passiveMatch.groups.participle.toLowerCase()) ? passiveMatch : active.exec(clause);
  if (!match) return null;
  const verb = match.groups.verb;
  const where = unit.start + initial.length + who[0].length + between.length;
  const marker = (initial || between).trim().replace(/,$/, '');
  const actor = who[0].trim().toLowerCase();
  const year = /^in (\d{4})$/i.exec(marker);
  const yearDelta = year ? Number(year[1]) - new Date().getFullYear() : 0;
  const cue = isPast.test(marker) || yearDelta < 0 ? 'past' : isFuture.test(marker) || yearDelta > 0 ? 'future' : undefined;
  const sequential = isContinuation.test(marker);
  if (match === passiveMatch) {
    const auxiliary = verb.toLowerCase();
    const tense = auxiliary === 'will be' ? 'future' : ['was', 'were'].includes(auxiliary) ? 'past' : 'present';
    return { verb, start: where, actor, cue, marker, sequential, tense, passive: true,
      plural: auxiliary === 'will be' ? isPlural(actor) : ['are', 'were'].includes(auxiliary) };
  }
  const parsed = finiteVerb(verb);
  return parsed && { verb, start: where, actor, cue, marker, sequential, ...parsed };
}

function correctVerb(event, expected) {
  if (event.passive) {
    if (expected === 'future') return matchCase(event.verb, 'will be');
    if (expected === 'past') return matchCase(event.verb, event.plural ? 'were' : 'was');
    if (event.actor === 'i') return matchCase(event.verb, 'am');
    return matchCase(event.verb, event.plural ? 'are' : 'is');
  }
  const { base, previous, third } = event.form;
  const plural = isPlural(event.actor) || event.actor === 'i';
  return matchCase(event.verb, expected === 'past' ? previous : expected === 'future' ? 'will ' + base : plural ? base : third);
}

const messages = {
  past: 'This time expression places the research action in the past.',
  future: 'This time expression places the research action in the future.',
  sequence: 'The nearby verb describes the same sequence of research actions in a different tense.',
  anchoredSequence: 'The earlier time expression places this sequence of research actions in the past.'
};

export function inspectTenseConsistency(text, units = reviewSentences(text)) {
  const findings = [];
  let last;
  let reportingSection = false;
  function add(event, expected, severity, context, earlier) {
    const replacement = correctVerb(event, expected);
    if (replacement === event.verb) return;
    const reason = severity === 'error' ? expected : earlier.timeEvidence ? 'anchoredSequence' : 'sequence';
    findings.push({ start: event.start, original: event.verb, replacement, category: 'Tense consistency', source: 'Local',
      rule: 'tense-' + severity, severity, message: messages[reason], context,
      evidence: earlier?.timeEvidence || earlier?.verb, evidenceKind: earlier?.timeEvidence ? 'time' : 'verb' });
  }
  for (const unit of units) {
    if (reportingHeading.test(unit.original) || sectionHeading.test(unit.original)) {
      reportingSection = reportingHeading.test(unit.original);
      last = undefined;
      continue;
    }
    const event = readEvent(unit);
    if (!event) { last = undefined; continue; }
    const gap = last ? text.slice(last.end, unit.start) : '';
    const connected = last && last.actor === event.actor && !/[\u0007\f]|(?:[\r\n]\s*){2,}/.test(gap.replace(/\r\n/g, '\n'));
    let expected = event.tense;
    let timeEvidence;
    if (event.cue && event.cue !== event.tense && (event.cue === 'past' || event.tense === 'past')) {
      expected = event.cue;
      if (event.cue === 'past') timeEvidence = event.marker;
      add(event, expected, 'error', unit.original);
    } else if (!event.cue && connected && !deliberateShift.test(unit.original) && event.tense !== last.tense && last.tense !== 'future' && event.tense !== 'future' &&
        (event.sequential || reportingSection)) {
      expected = last.tense;
      timeEvidence = last.timeEvidence;
      add(event, expected, 'warning', unit.original, last);
    }
    if (!event.passive && expected !== 'future' && !deliberateShift.test(unit.original)) {
      const following = unit.original.slice(event.start + event.verb.length - unit.start);
      for (const match of following.matchAll(coordinated)) {
        if (/\bto\s+[a-z]+\b/i.test(following.slice(0, match.index))) break;
        const next = finiteVerb(match.groups.verb);
        if (next && next.tense !== expected) {
          const start = event.start + event.verb.length + match.index + match[0].lastIndexOf(match.groups.verb);
          add({ ...event, ...next, start, verb: match.groups.verb }, expected, 'warning', unit.original, { verb: event.verb, timeEvidence });
        }
      }
    }
    last = { verb: event.verb, actor: event.actor, tense: expected, timeEvidence, end: unit.start + unit.original.length };
  }
  return findings;
}
