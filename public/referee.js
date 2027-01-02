import { localReview, matchCase } from './analysis.js';
import { passageSections } from './passage-context.js';
import { inspectConsistency, inspectSubmission } from './manuscript-checks.js';
import { wordDiff } from './review-diff.js';
import { groupSentenceSuggestions } from './sentence-review.js';

// These prompts ask for evidence. They are never passed to a replacement API.
const checks = [
  ['metric-unit', /\b(?:permeability(?:\s+of|\s+was|\s+is|\s+reached)?\s+[≤≥<>≈~]?\s*\d+(?:\.\d+)?\s*GPU|permeance(?:\s+of|\s+was|\s+is|\s+reached)?\s+[≤≥<>≈~]?\s*\d+(?:\.\d+)?\s*Barrer)\b/gi,
    '指标与单位', '请核对计算是否计入膜厚。GPU 常用于 permeance，Barrer 常用于 permeability，需据原始计算确认指标和单位。',
    'Check the thickness normalization and units. GPU is used for permeance and Barrer for permeability.'],
  ['evidence', /\b(?:unequivocally|conclusively|definitively)\s+(?:prove[sd]?|demonstrate[sd]?|establish(?:es|ed)?)\b|\b(?:proves? that|without (?:any )?doubt)\b/gi,
    '结论强度', '哪些对照或独立证据排除了其他解释？若数据只支持相关性，请限定结论范围。',
    'Which controls or independent evidence rule out alternative explanations? Check that the strength of this claim matches the data.'],
  ['novelty', /\b(?:for the first time|the (?:very )?first (?:report|study|demonstration)|unprecedented|best[- ]ever)\b/gi,
    '创新性', '请指明与哪些已有研究比较、比较条件是否一致，并核实优先权或最高性能的表述。',
    'Which prior studies and matched conditions support this priority or performance claim?'],
  ['conditions', /\b(?:standard conditions|usual conditions|an appropriate amount|a suitable amount|for some time|until completion|room temperature)\b/gi,
    '方法复现', '请核对方法或补充材料是否给出了实际数值、范围或终点判据。若该条件影响结果，请在文中注明。',
    'Where are the actual range, quantity or endpoint criteria reported? Specify them if they affect reproducibility.'],
  ['control', /\b(?:the control|a control|control sample)\b/gi,
    '比较基准', '请核对对照样品的组成、处理条件和唯一变化因素是否交代清楚。',
    'Are the control composition, treatment conditions and varying factor defined?',
    (sentence,near)=>/\b(?:higher|lower|better|greater|smaller|compared)\b/i.test(sentence) &&
      !/\b(?:untreated|unmodified|without|consisted of|served as)\b/i.test(near)],
  ['baseline', /\b(?:improved|enhanced|increased|decreased|reduced)\s+by\s+(?:approximately\s+)?[\d.]+\s*%/gi,
    '比较基准', '这一相对变化以哪个样品或初始值为基准？请核实比较条件，以及百分比和百分点的区别。',
    'Which baseline and conditions define this relative change? Distinguish percent from percentage points.',
    (sentence)=>!/\b(?:compared|relative|versus|from|control|baseline|than|vs\.)\b/i.test(sentence)],
  ['uncertainty', /±\s*(?:\d+(?:\.\d+)?|\.\d+)/g,
    '不确定性', '请在正文、方法或图注中说明 ± 表示标准差、标准误还是置信区间，并给出独立重复数。',
    'Define the uncertainty measure and number of independent replicates in the text, methods or legend.',
    (sentence,near)=>!/\b(?:SD|SEM|CI|s\.d\.|s\.e\.m\.|standard (?:deviation|error)|confidence interval|uncertaint(?:y|ies))\b/i.test(near)],
  ['error-bars', /\berror bars?\b/gi,
    '图表说明', '图注是否定义了误差棒的含义、重复次数和独立样本数？',
    'Does the legend define the error bars and the number of independent replicates?',
    (sentence,near)=>!/\b(?:SD|SEM|CI|standard (?:deviation|error)|confidence interval|range)\b/i.test(near)],
  ['statistics', /\b(?:statistically significant|significantly (?:higher|lower|different|increased|decreased|improved))\b/gi,
    '统计依据', '请核对统计检验、样本量和效应量是否可查。若仅指变化幅度，请避免暗示统计显著性。',
    'Check the statistical test, sample size and effect estimate. Does this wording imply a statistical result?',
    (sentence,near)=>!/\b(?:p\s*[=<>≤≥]|ANOVA|t[- ]test|confidence interval|Mann[-– ]Whitney)/i.test(near)],
  ['p-value', /\bp\s*=\s*[−+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?(?![\w%]|\.\d|\s+%)/gi,
    '概率值', '请对照原始统计输出核实 p 值及其报告精度。不要直接推算替代数值。',
    'Check this p-value and its reporting precision against the original statistical output.',
    (_,__,value)=>{const p=Number(value.split('=')[1].trim().replace('−','-'));return p<=0||p>1;}],
  ['unit', /\b\d+(?:\.\d+)?[ \t]*moll\b/g,
    '单位拼写', '请对照实验记录核实单位。mol 与 mmol 数量级不同，无法仅凭拼写确定。',
    'Check the experimental record for the intended unit. Spelling alone cannot distinguish mol from mmol.']
];

// Scientific concerns need an author decision. Language edits may change the
// surrounding prose but must not quietly add or remove a flagged claim.
export function preservesReviewTerms(original,replacement){
  const terms=(text,re)=>(text.match(re)??[]).map(s=>s.toLowerCase().replace(/\s+/g,' ')).sort().join('|');
  return checks.every(([,re])=>terms(original,re)===terms(replacement,re));
}

export function refereeNotes(text, stories) {
  const notes=[];
  for (const story of stories??[{text,start:0}]) {
    if(text.slice(story.start,story.start+story.text.length)!==story.text)continue;
    const add=(start,original,rule,title,message,english)=>{
      notes.push({start:story.start+start,original,rule:'review-'+rule,title,message,english,
        category:'Author check',source:'Local',note:true});
    };
    for(const part of passageSections(story.text)){
      if(part.references)continue;
      const prose=story.text.slice(part.start,part.end);
      for(const [rule,pattern,title,message,english,test] of checks){
        for(const match of prose.matchAll(pattern)){
          const at=match.index, end=at+match[0].length;
          const left=prose.slice(Math.max(0,at-250),at).split(/[.!?]\s+|[\r\n]/).at(-1);
          const right=prose.slice(end,end+250).split(/[.!?]\s+|[\r\n]/)[0];
          const near=prose.slice(Math.max(0,at-230),end+230);
          if(test&&!test(left+match[0]+right,near,match[0]))continue;
          add(part.start+at,match[0],rule,title,message,english);
        }
      }
    }
    const body=[...passageSections(story.text)].filter(part=>!part.references);
    for (const item of inspectConsistency(story.text)) {
      if(!['abbreviation-conflict','abbreviation-first-use'].includes(item.type))continue;
      const loc=item.locations[0];
      if(!item.locations.every(x=>body.some(part=>part.start<=x.start&&x.start<part.end)))continue;
      const conflict=item.type==='abbreviation-conflict';
      add(loc.start,loc.original,item.type,'缩写定义',
        conflict?'同一缩写有多种全称，请核对全文用法。':'此缩写早于全称出现，建议在首次使用时说明。',
        conflict?'Check competing definitions for this abbreviation.':'Define this abbreviation at first use.');
    }
    for (const item of inspectSubmission(story.text)) {
      if (!['citation-missing','doi-duplicate'].includes(item.type)) continue;
      const loc=item.locations.at(-1), missing=item.type==='citation-missing';
      add(loc.start,loc.original,item.type,'引文核对',missing?'未在可识别的文献表中找到相应条目，请核对引用。':'同一 DOI 出现多次，请核对是否重复收录。',
        missing?'Check this citation against the reference list.':'Check for a duplicate DOI in the reference list.');
    }
  }
  return notes.sort((a,b)=>a.start-b.start);
}

const localMessages={
  'common-typo':'修正常见拼写错误。','subject-verb-agreement':'使动词与主语的单复数一致。',
  'double-space':'删除多余空格。','punctuation-space':'删除标点前的空格。',
  'first-person':'第一人称代词应大写。','repeated-word':'删除意外重复的单词。'
};
const actions={
  measurement:'measure',investigation:'investigate',evaluation:'evaluate',assessment:'assess',
  comparison:'compare',determination:'determine',calculation:'calculate',examination:'examine',
  observation:'observe',inspection:'inspect',estimation:'estimate',simulation:'simulate',
  review:'review',validation:'validate',verification:'verify',test:'test',use:'use'
};

// Return ordered, non-overlapping prose ranges for Word, preserving the offset
// of each story and excluding bibliographies and direct quotations.
export function editableProse(body,stories){
  const ranges=[];
  for(const story of stories??[{text:body,start:0}]){
    if(body.slice(story.start,story.start+story.text.length)!==story.text)continue;
    for(const part of passageSections(story.text)){
      if(part.references)continue;
      const start=story.start+part.start,end=story.start+part.end;
      let cursor=start;
      for(const match of body.slice(start,end).matchAll(/“[^”\r\n]*”|"[^"\r\n]*"|‘[^’\r\n]*’|(?<!\w)'[^'\r\n]+'(?!\w)/g)){
        if(start+match.index>cursor)ranges.push({start:cursor,end:start+match.index});
        cursor=start+match.index+match[0].length;
      }
      if(cursor<end)ranges.push({start:cursor,end});
    }
  }
  return ranges;
}

export function inProse(issues,ranges){
  let cursor=0;
  return [...issues].sort((a,b)=>a.start-b.start).filter(i=>{
    while(cursor<ranges.length&&ranges[cursor].end<=i.start)cursor++;
    return cursor<ranges.length&&ranges[cursor].start<=i.start&&i.start+i.original.length<=ranges[cursor].end;
  });
}

export function academicVerbs(prose,dialect){
  const edits=[];
  const add=(match,replacement,rule,message)=>edits.push({start:match.index,original:match[0],
    replacement,source:'Local',category:'Clarity',rule,message});
  // Restrict the verb form to explicit subjects. "was conducted", "will
  // conduct" and "we have conducted" cannot be inflected by this rule.
  const lightVerb=/(?<=\b(?:[Ww]e|[Tt]hey|I) )(perform(?:ed)?|conduct(?:ed)?|carried out|carry out|made|make) (?:a (measurement|comparison|determination|calculation|simulation|review|test|validation|verification)|an (investigation|evaluation|assessment|analysis|examination|observation|inspection|estimation)|(use)) of(?= [\p{L}\d])/gu;
  for(const m of prose.matchAll(lightVerb)){
    const verb=actions[m[2]??m[3]??m[4]]??(dialect==='en-US'?'analyze':'analyse');
    const past=/^(performed|conducted|carried out|made)$/.test(m[1]);
    add(m,past?verb+(verb.endsWith('e')?'d':'ed'):verb,'direct-verb','用直接动词说明动作，保留主语和时态。');
  }
  for(const m of prose.matchAll(/(?:^|(?<=[.!?] ))The (?:purpose|aim|objective|goal) of (?:this|the present) (study|work|research|paper|project) (was|is) to(?= [a-z])/gm)){
    add(m,'This '+m[1]+(m[2]==='was'?' aimed to':' aims to'),'study-aim','让研究目的更直接，保留原文的时态。');
  }
  for(const m of prose.matchAll(/(?:^|(?<=[.!?] ))It is (?:worth noting|important to note) that (the|we|our|these|this|those|they|it|a|an)\b/gm)){
    add(m,matchCase(m[0],m[1]),'direct-opening','删去提示性开场，直接陈述要点。');
  }
  for(const m of prose.matchAll(/\b(?:[Oo]n a (daily|weekly|monthly|yearly|regular) basis|[Aa]t the present time|[Ii]n close proximity to|[Ii]n the near vicinity of)\b/g)){
    const shorter=m[1]==='regular'?'regularly':m[1]??(/^at /i.test(m[0])?'now':'near');
    add(m,matchCase(m[0],shorter),'short-phrase','用简短的时间或地点表达。');
  }
  return edits.sort((a,b)=>a.start-b.start);
}

export function localEdits(text,academic=true,dialect='en-GB') {
  const edits=[];
  for(const part of passageSections(text)){
    if(part.references)continue;
    const prose=text.slice(part.start,part.end);
    const candidates=localReview(prose);
    if(academic)for(const edit of academicVerbs(prose,dialect))edits.push({...edit,start:part.start+edit.start});
    for(const edit of candidates){
      if(edit.rule==='repeated-word'&&!/^(?:the|an?|of|to|in|and|for|with|on|or)$/i.test(edit.replacement))continue;
      if(academic&&edit.rule==='first-person'&&!/^i\s+(?:am|have|was|will|would|did)\b/i.test(prose.slice(edit.start)))continue;
      if(edit.rule==='common-typo'&&edit.original===edit.original.toUpperCase())continue;
      const message=localMessages[edit.rule]??(edit.category==='Clarity'?'用更简洁的表达，保留原意。':null);
      if(!message)continue;
      edits.push({...edit,start:part.start+edit.start,message});
    }
  }
  return groupSentenceSuggestions(text,inProse(edits,editableProse(text)))
    .filter(i=>!academic||preservesReviewTerms(i.original,i.replacement));
}

// Map only changed source words to inline marks. An insertion uses the nearest
// word as its anchor. Offsets refer to the original UTF-16 document.
export function spansFor(issue) {
  const {start,original,replacement}=issue;
  if(issue.note||!replacement)return [{start,end:start+original.length}];
  let at=0;
  const spans=[];
  for (const part of wordDiff(original,replacement)) {
    if(part.kind==='insert'){
      if(spans.at(-1)?.end!==start+at){
        const word=/\S+/.exec(original.slice(at));
        const before=/\S+\s*$/.exec(original.slice(0,at));
        const offset=word?at+word.index:before?.index??0;
        spans.push({start:start+offset,end:start+offset+(word?.[0].length??before?.[0].length??original.length)});
      }
    }else{
      if(part.kind==='delete')spans.push({start:start+at,end:start+at+part.text.length});
      at+=part.text.length;
    }
  }
  return spans;
}

export function markSegments(issues,active){
  const points=[];
  for(const item of issues){
    for(const {start,end} of spansFor(item)){
      if(end>start)points.push({index:start,item,add:true},{index:end,item,add:false});
    }
  }
  points.sort((a,b)=>a.index-b.index||Number(a.add)-Number(b.add));
  const open=new Map(),segments=[];
  let prev=0;
  for(const {index,item,add} of points){
    if(index>prev&&open.size){
      const current=open.has(active)?active:[...open.keys()].find(i=>i.note)??open.keys().next().value;
      if(segments.at(-1)?.item===current&&segments.at(-1).end===prev)segments.at(-1).end=index;
      else segments.push({start:prev,end:index,item:current});
    }
    if(add)open.set(item,(open.get(item)??0)+1);
    else if(open.get(item)===1)open.delete(item);
    else open.set(item,open.get(item)-1);
    prev=index;
  }
  return segments;
}

// Keep an author question through a sentence edit only if its exact phrase
// can still be identified once in that replacement. Never search other sentences.
export function rebaseQuestions(questions,edits,updated){
  const changes=[...edits].sort((a,b)=>a.start-b.start);
  const result=[];
  let pos=0,delta=0;
  for(const note of [...questions].sort((a,b)=>a.start-b.start)){
    while(pos<changes.length&&changes[pos].start+changes[pos].original.length<=note.start){
      const edit=changes[pos++];
      delta+=edit.replacement.length-edit.original.length;
    }
    let start=note.start+delta;
    const edit=changes[pos];
    if(edit&&edit.start<note.start+note.original.length){
      if(edit.start>note.start||note.start+note.original.length>edit.start+edit.original.length)continue;
      const index=edit.replacement.indexOf(note.original);
      if(index<0||index!==edit.replacement.lastIndexOf(note.original))continue;
      start=edit.start+delta+index;
    }
    if(updated.slice(start,start+note.original.length)===note.original)result.push({...note,start});
  }
  return result;
}

export function combineReviews(body,local,model,notes){
  const valid=i=>Number.isSafeInteger(i.start)&&i.start>=0&&i.original&&body.slice(i.start,i.start+i.original.length)===i.original;
  // Model proposals for a whole sentence supersede the individual edits it contains.
  const ordered=[...model].filter(i=>valid(i)&&!i.note&&i.replacement?.trim()&&i.replacement!==i.original).sort((a,b)=>a.start-b.start);
  const edits=[];
  let end=0;
  for(const i of ordered){
    if(i.start<end)continue;
    edits.push(i);
    end=i.start+i.original.length;
  }
  let cursor=0;
  const remaining=[];
  for(const i of local){
    if(!valid(i)||!i.replacement?.trim()||i.note)continue;
    while(cursor<edits.length&&edits[cursor].start+edits[cursor].original.length<=i.start)cursor++;
    if(!edits[cursor]||edits[cursor].start>=i.start+i.original.length)remaining.push(i);
  }
  const result=[],seen=new Set();
  end=0;
  for(const i of [...edits,...remaining].sort((a,b)=>a.start-b.start)){
    if(i.start<end)continue;
    end=i.start+i.original.length;
    result.push(i);
  }
  for(const note of notes){
    if(!note.note||!valid(note))continue;
    const key=note.start+'|'+note.original;
    if(!seen.has(key)){seen.add(key);result.push(note);}
  }
  return result.sort((a,b)=>a.start-b.start||Number(!!b.note)-Number(!!a.note));
}
