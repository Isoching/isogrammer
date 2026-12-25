const sections = [
  [/^(?:abstract|summary|摘要)$/i, 'abstract'],
  [/^(?:introduction|background|literature review|引言|前言|研究背景)$/i, 'introduction'],
  [/^(?:(?:materials and |experimental )?methods|experimental(?: section)?|methodology|材料与方法|实验方法|实验部分)$/i, 'methods'],
  [/^(?:results|findings|performance evaluation|结果|实验结果)$/i, 'results'],
  [/^(?:results (?:and|&) discussion|discussion|conclusions?|讨论|结论|结果与讨论)$/i, 'discussion'],
  [/^(?:supplementary information|supporting information|supplementary material|补充信息|补充材料)$/i, 'supplementary'],
  [/^(?:response to (?:the )?reviewers?|rebuttal|reviewer comments?|审稿回复|审稿意见回复)$/i, 'response']
];
const numbering = /^\d+(?:\.\d+)*\.?\s+/;
const stopHeading = /^(?:references|bibliography|acknowledg(?:e)?ments?|参考文献|致谢)\s*[:：.]?$/i;
const subheading = /^\d+(?:\.\d+)+\.?\s+(?!(?:bar|Barrer|GPU|[mkM]?Pa|[µμmk]?[gLm]|K|Da|h|min|s)\b)\p{L}/u;
const boundary = /[\u0007\v\f\ufffc]/;
const windowSize = 500;

export function sectionHeading(line) {
  const title = line.trim().replace(numbering, '');
  if (title.length > 55 || /[!?。！？]/.test(title)) return;
  const name = title.split(/[:：.]/)[0].trim();
  return sections.find(([pattern]) => pattern.test(name))?.[1];
}

// Split once, so neighbouring passages never cross a heading or table cell.
export function* passageSections(body) {
  let start=0, section='unknown', heading='', references=false;
  for (const match of body.matchAll(/[^\r\n\u0007\v\f\ufffc]+|[\u0007\v\f\ufffc]/g)) {
    const line=match[0].trim();
    if (line.length>100)continue;
    const title=line.replace(numbering,'');
    const reset=boundary.test(match[0])||stopHeading.test(title);
    // A labelled sentence such as "Results: Flux increased." is prose.
    const key=/[:：.]\s*\S/.test(title)?undefined:sectionHeading(line);
    const sub=subheading.test(line)&&!/[.?!。！？]$/.test(line);
    if (!reset&&!key&&!sub)continue;
    if (match.index>start)yield {start,end:match.index,heading,section,references};
    start=match.index+match[0].length;
    heading=reset?'':line;
    section=reset?'unknown':key??section;
    if(key||stopHeading.test(title))references=/^(?:references|bibliography|参考文献)\s*[:：.]?$/i.test(title);
  }
  if(start<body.length)yield {start,end:body.length,heading,section,references};
}

// Use the exact host offset. A text search could select another occurrence or
// accidentally use the body as context for a footnote or header.
export function passageContextFor(body, snapshot, issue) {
  const offset = snapshot.offset ?? snapshot.base;
  if (!['selection', 'paragraph'].includes(snapshot.scope) || !Number.isSafeInteger(offset) || offset < 0 ||
      !Number.isSafeInteger(issue.start) || issue.start < 0 || !issue.original.trim() ||
      body.slice(offset, offset + snapshot.text.length) !== snapshot.text ||
      snapshot.text.slice(issue.start, issue.start + issue.original.length) !== issue.original) return {};
  const start = offset + issue.start;
  const end = start + issue.original.length;
  for(const part of passageSections(body)){
    if(part.start>start)break;
    if(part.end<end)continue;
    return nearbyText(body,part,start,end);
  }
  return {};
}

export function nearbyText(body,part,start,end) {
  const before=body.slice(Math.max(part.start,start-windowSize),start).replace(/^[\udc00-\udfff]/,'').trim();
  const after=body.slice(end,Math.min(part.end,end+windowSize)).replace(/[\ud800-\udbff]$/,'').trim();
  return {before,after,heading:part.heading,section:part.section};
}
