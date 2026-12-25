import { reviewBatches, reviewSentences } from './sentence-review.js';
import { passageSections, passageContextFor, nearbyText } from './passage-context.js';

export function firstChange(previous, current) {
  if (typeof previous!=='string' || previous===current) return;
  let offset=0;
  while(offset<previous.length && previous[offset]===current[offset]) offset++;
  return offset;
}

function* eligibleParts(body,stories) {
  for (const story of stories??[{start:0,text:body}]) {
    if (body.slice(story.start,story.start+story.text.length)!==story.text)continue;
    for (const part of passageSections(story.text)) {
      yield {...part,start:story.start+part.start,end:story.start+part.end};
    }
  }
}

// Run a changed sentence first without breaking offsets or forcing all later
// batches to shift. Keep the remaining text in its original batch order.
function* prioritizeSentence(text,batches,priority) {
  for(const batch of batches){
    if(batch.count<=1 || priority==null || priority<batch.offset || priority>batch.offset+batch.text.length){
      yield batch;
      continue;
    }
    const units=reviewSentences(batch.text);
    const i=units.findIndex(u=>u.start+u.original.length>=priority-batch.offset);
    if(i<0){yield batch;continue;}
    for(const group of [units.slice(0,i),[units[i]],units.slice(i+1)]) {
      if(!group.length)continue;
      const offset=batch.offset+group[0].start;
      const end=batch.offset+group.at(-1).start+group.at(-1).original.length;
      yield {offset,text:text.slice(offset,end),count:group.length};
    }
  }
}

export function manuscriptBatches(body,{limit=1800,size=8,context=true,priority,stories}={}) {
  const batches=[];
  for(const part of eligibleParts(body,stories)) {
    if(part.references)continue;
    const text=body.slice(part.start,part.end);
    const localPriority=priority==null?undefined:priority-part.start;
    for (const batch of prioritizeSentence(text,reviewBatches(text,limit,size),localPriority)) {
      const left=batch.offset, right=left+batch.text.length;
      const nearby=context?nearbyText(body,part,part.start+left,part.start+right):undefined;
      batches.push({...batch,offset:left+part.start,context:nearby});
    }
  }
  if (Number.isSafeInteger(priority) && priority>=0 && batches.length) {
    const at=batches.findIndex(b=>b.offset+b.text.length>=priority);
    if(at!==0)batches.unshift(...batches.splice(at,1));
  }
  return batches;
}

export function currentPassage(body,start,end=start,context=true) {
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end>body.length||end<start)return;
  let original=body.slice(start,end).trim();
  if(original) start+=body.slice(start,end).indexOf(original);
  else {
    if(start!==end)return;
    const lineStart=Math.max(body.lastIndexOf('\n',start-1),body.lastIndexOf('\r',start-1))+1;
    const lineEnd=body.slice(start).search(/[\r\n]/);
    const line=body.slice(lineStart,lineEnd<0?undefined:start+lineEnd);
    const units=reviewSentences(line);
    const unit=units.find(item=>item.start+item.original.length>=start-lineStart)??units.at(-1);
    if(!unit)return;
    start=lineStart+unit.start;
    original=unit.original;
  }
  const nearby=context?passageContextFor(body,{scope:'selection',offset:start,text:original},{start:0,original}):undefined;
  return {start,original,context:nearby};
}

// Match the snapshot by offset even when the same sentence occurs more than once.
export function applyChanges(text,edits) {
  const parts=[];
  let next=0;
  for (const edit of [...edits].sort((a,b)=>a.start-b.start)) {
    const {start,original,replacement}=edit;
    if(!Number.isSafeInteger(start)||start<next||!original||!replacement?.trim()||
       text.slice(start,start+original.length)!==original) throw Error('原文已变化，请重新润色。');
    parts.push(text.slice(next,start),replacement);
    next=start+original.length;
  }
  parts.push(text.slice(next));
  return parts.join('');
}
