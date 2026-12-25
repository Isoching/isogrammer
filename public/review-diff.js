function tokens(value) {
  return value.match(/[\p{L}\p{N}]+(?:[’'\-][\p{L}\p{N}]+)*|\s+|[^\s]/gu) ?? [];
}

export function wordDiff(original, replacement) {
  const before = tokens(original);
  const after = tokens(replacement);
  if (before.length * after.length > 100000) {
    // Long paragraphs often have a small revision inside a large unchanged span.
    // Trim it before allocating the LCS table. Always bound the worst case.
    const limit=Math.min(before.length,after.length);
    let left=0,right=0;
    while(left<limit && before[left]===after[left])left++;
    while(left+right<limit && before.at(-1-right)===after.at(-1-right))right++;
    const a=before.slice(left,before.length-right), b=after.slice(left,after.length-right);
    const changed=a.length*b.length<=100000 ? wordDiff(a.join(''),b.join('')) :
      [{kind:'delete',text:a.join('')},{kind:'insert',text:b.join('')}];
    return [
      ...(left?[{kind:'equal',text:before.slice(0,left).join('')}]:[]),
      ...changed,
      ...(right?[{kind:'equal',text:before.slice(-right).join('')}]:[])
    ];
  }
  const width = after.length + 1;
  const common = new Uint16Array((before.length + 1) * width);
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      common[i * width + j] = before[i] === after[j] ? 1 + common[(i + 1) * width + j + 1] :
        Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
    }
  }
  const output = [];
  function add(kind, text) {
    if (output.at(-1)?.kind === kind) output.at(-1).text += text;
    else output.push({ kind, text });
  }
  let i = 0;
  let j = 0;
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) {
      add('equal', before[i]);
      i++;
      j++;
    } else if (i < before.length && (j === after.length || common[(i + 1) * width + j] >= common[i * width + j + 1])) {
      add('delete', before[i++]);
    } else add('insert', after[j++]);
  }
  return output;
}

export function remainingSuggestions(issues, applied, replacement, newBody) {
  const oldEnd = applied.start + applied.original.length;
  const delta = replacement.length - applied.original.length;
  return issues.flatMap(issue => {
    if (issue.start < oldEnd && issue.start + issue.original.length > applied.start) return [];
    const start = issue.start >= oldEnd ? issue.start + delta : issue.start;
    return newBody.slice(start, start + issue.original.length) === issue.original ? [{ ...issue, start }] : [];
  });
}
