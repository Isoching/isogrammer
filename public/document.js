import { sentenceAt } from './analysis.js';
import { passageContextFor } from './passage-context.js';
import { nativeAnnotations } from './word-annotations.js';
import { wordDiff } from './review-diff.js';

const historyKey = 'isogrammer-activity-v1';
const changed = 'The text or selection changed. Run the tool again before applying this change.';

function currentPassageContext(body, snapshot, issue, current) {
  if (snapshot.scope !== current.snapshot.scope || snapshot.text !== current.snapshot.text ||
      (snapshot.offset ?? snapshot.base) !== (current.snapshot.offset ?? current.snapshot.base) ||
      issue.start !== current.issue.start || issue.original !== current.issue.original) return {};
  return passageContextFor(body, snapshot, issue);
}

export function literalOccurrence(text, original, start) {
  if (!original || text.slice(start, start + original.length) !== original) return null;
  let index = 0;
  let count = 0;
  let position = -1;
  while ((index = text.indexOf(original, index)) !== -1) {
    if (index === start) position = count;
    count++;
    index += original.length;
  }
  return position < 0 ? null : { position, count };
}

async function findLiteralRange(context, root, snapshot, original, start) {
  const occurrence = literalOccurrence(snapshot.text, original, start);
  if (!occurrence) throw new Error(changed);
  const found = root.search(original.replaceAll('^', '^^'), { matchCase: true, matchWildcards: false,
    matchWholeWord: false, ignorePunct: false, ignoreSpace: false });
  found.load('items/text');
  await context.sync();
  const exact = found.items.filter(item => item.text === original);
  if (exact.length !== occurrence.count) throw new Error('Word could not safely locate this phrase. Select it directly and run the tool again.');
  const target = exact[occurrence.position];
  if (exact.length > 1) {
    const prefix = root.getRange('Start').expandTo(target.getRange('Start'));
    prefix.load('text');
    await context.sync();
    if (prefix.text !== snapshot.text.slice(0, start)) throw new Error('Word could not safely locate this occurrence. Select it directly and run the tool again.');
  }
  return target;
}

async function findRange(context, root, snapshot, issue) {
  const { original, start } = issue;
  if (snapshot.text.slice(start, start + original.length) !== original) throw new Error(changed);
  if (!/[\r\n\t\v\f\u0007]/.test(original) && original.replaceAll('^', '^^').length <= 240) {
    return findLiteralRange(context, root, snapshot, original, start);
  }
  if (/[\r\n\v\f\u0007]/.test(original)) throw new Error('Select this passage in Word to review it directly.');
  const parts = original.split('\t');
  const head = [...parts[0]].slice(0, 96).join('');
  const tail = [...parts.at(-1)].slice(-96).join('');
  if (!head || !tail) throw new Error('Select this passage in Word to review it directly.');
  const headRange = await findLiteralRange(context, root, snapshot, head, start);
  const tailRange = await findLiteralRange(context, root, snapshot, tail, start + original.length - tail.length);
  const full = headRange.expandTo(tailRange).load('text');
  await context.sync();
  if (full.text !== original) throw new Error(changed);
  return full;
}

export async function replaceSelectedParagraphText(context, range, original, replacement) {
  const before = original.split(/\r\n?|\n/);
  const after = replacement.split(/\r\n?|\n/);
  if (before.length !== after.length || before.some((line, index) => Boolean(line) !== Boolean(after[index]))) {
    throw new Error('The replacement must keep the selected paragraph breaks.');
  }
  const paragraphs = range.paragraphs.load('items');
  await context.sync();
  const pieces = paragraphs.items.map(paragraph => paragraph.getRange('Content').intersectWithOrNullObject(range).load('text'));
  await context.sync();
  const selected = pieces.filter(piece => !piece.isNullObject && piece.text);
  const lines = before.filter(Boolean);
  const replacements = after.filter(Boolean);
  if (selected.length !== lines.length || selected.some((piece, index) => piece.text !== lines[index])) {
    throw new Error('Word could not safely match the selected paragraph text. Edit one paragraph at a time.');
  }
  // Replace the text inside each paragraph and leave Word's paragraph marks in place.
  selected.forEach((piece, index) => piece.insertText(replacements[index], 'Replace'));
}

export async function applyTrackedEdit(context, edit) {
  const document = context.document.load('changeTrackingMode');
  await context.sync();
  if (document.changeTrackingMode !== 'Off') return edit();

  document.changeTrackingMode = 'TrackAll';
  try {
    await context.sync();
    await edit();
    await context.sync();
  }
  finally {
    document.changeTrackingMode = 'Off';
    await context.sync();
  }
}

// Keep equal text out of the write ranges. In particular, replacing "was" in
// a sentence must not reformat the author's subscripts, fields or equations.
export function wordEditParts(original,replacement) {
  const parts=[];
  let offset=0,pending;
  for(const {kind,text} of wordDiff(original,replacement)){
    if(kind==='equal'){pending=undefined;offset+=text.length;continue;}
    if(!pending){
      pending={start:offset,original:'',replacement:'',where:'Replace'};
      parts.push(pending);
    }
    if(kind==='delete'){pending.original+=text;offset+=text.length;}
    else pending.replacement+=text;
  }
  for(const part of parts)if(!part.original){
    // Word search cannot anchor an empty string. Insert next to an existing
    // token without replacing it or its formatting.
    const next=/^\S+|^\s+/u.exec(original.slice(part.start));
    if(next){part.original=next[0];part.where='Before';}
    else{
      const previous=/\S+$|\s+$/u.exec(original);
      if(!previous)throw Error(changed);
      part.start=previous.index;part.original=previous[0];part.where='After';
    }
  }
  return parts;
}

export function reviewPlan(text,edits){
  let cursor=0,after='';
  const sorted=[...edits].sort((a,b)=>a.start-b.start);
  const inverse=[];
  for(const {start,original,replacement,note} of sorted){
    if(note||!Number.isSafeInteger(start)||start<cursor||!original||typeof replacement!=='string'||
       !replacement.trim()||original===replacement||/[\r\n\v\f\u0007\ufffc]/.test(original+replacement)||
       text.slice(start,start+original.length)!==original)throw Error(changed);
    after+=text.slice(cursor,start);
    inverse.push({start:after.length,original:replacement,replacement:original});
    after+=replacement;
    cursor=start+original.length;
  }
  if(!inverse.length)throw Error(changed);
  return {after:after+text.slice(cursor),inverse,sorted};
}

// Resolve every range before the first write. The second read also catches
// typing during a long Word search, including edits before a repeated sentence.
export async function writeReviewRanges(context,snapshot,edits,readStories,track=false){
  if(snapshot.scope!=='document')throw Error(changed);
  const {sorted}=reviewPlan(snapshot.text,edits);
  const fresh=await readStories(context);
  if(fresh.text!==snapshot.text)throw Error(changed);
  const writes=[];
  for(const issue of sorted){
    const source=(snapshot.stories??[{start:0,id:'body',text:snapshot.text}]).find(s=>
      issue.start>=s.start&&issue.start+issue.original.length<=s.start+s.text.length);
    const story=fresh.stories.find(s=>s.id===source?.id);
    if(!story||story.start!==source.start||story.text!==source.text)throw Error(changed);
    const sentence=await findRange(context,story.range,story,{...issue,start:issue.start-story.start});
    for(const part of wordEditParts(issue.original,issue.replacement)){
      const range=part.original===issue.original?sentence:
        await findRange(context,sentence,{text:issue.original},part);
      writes.push({range,part});
    }
  }
  const apply=async()=>{
    const current=await readStories(context);
    if(current.text!==snapshot.text||current.stories.length!==fresh.stories.length||
       current.stories.some((s,i)=>s.id!==fresh.stories[i].id||s.text!==fresh.stories[i].text))throw Error(changed);
    for(let i=writes.length-1;i>=0;i--){
      const {range,part}=writes[i];
      if(!part.replacement){
        if(!i)range.getRange('Start').select();
        range.delete();
      }else{
        const inserted=range.insertText(part.replacement,part.where);
        if(!i)inserted.select();
      }
    }
    await context.sync();
  };
  return track?applyTrackedEdit(context,apply):apply();
}

export function wordDocument() {
  const word = window.Word;
  const office = window.Office;
  const settings = office.context.document.settings;
  const supportsFootnotes = office.context.requirements.isSetSupported('WordApi', '1.5');
  const supportsTrackedEdits = office.context.requirements.isSetSupported('WordApi', '1.4');
  let saving = Promise.resolve();
  let editing = Promise.resolve();

  function edit(action) {
    const pending = editing.then(() => word.run(action));
    editing = pending.catch(() => {});
    return pending;
  }

  function update(key, getValue) {
    const pending = saving.then(() => new Promise((resolve, reject) => {
      settings.set(key, getValue(settings.get(key)));
      settings.saveAsync(result => {
        if (result.status === office.AsyncResultStatus.Succeeded) resolve();
        else reject(new Error('Word could not save the add-in data.'));
      });
    }));
    saving = pending.catch(() => {});
    return pending;
  }

  function rootFor(context, scope) {
    const document = context.document;
    if (scope === 'document') return document.body.getRange('Content');
    const selection = document.getSelection();
    if (scope === 'paragraph') return selection.paragraphs.getFirst().getRange('Content');
    return selection;
  }

  function documentPrefix(context, range) {
    return context.document.body.getRange('Start').expandToOrNullObject(range.getRange('Start')).load('text');
  }

  async function readRange(context, range, scope) {
    range.load('text');
    const prefix = scope === 'document' ? null : documentPrefix(context, range);
    await context.sync();
    const offset = prefix && !prefix.isNullObject ? prefix.text.length : null;
    return { scope, text: range.text, offset };
  }

  async function readPassage(context) {
    const selection = context.document.getSelection();
    const selected = await readRange(context, selection, 'selection');
    if (selected.text.trim()) return { snapshot: selected, issue: { original: selected.text, start: 0 } };
    if (selection.text) throw new Error('Select a passage with text or collapse the selection inside a sentence.');
    const paragraph = selection.paragraphs.getFirst().getRange('Content');
    const prefix = paragraph.getRange('Start').expandTo(selection.getRange('Start'));
    prefix.load('text');
    const snapshot = await readRange(context, paragraph, 'paragraph');
    const issue = sentenceAt(snapshot.text, prefix.text.length);
    if (!issue) throw new Error('Place the cursor in a sentence or select a passage.');
    return { snapshot, issue };
  }

  async function reviewDocumentRanges(context) {
    const { document } = context;
    const sections = document.sections.load('items');
    const footnotes = supportsFootnotes ? document.body.footnotes.load('items') : null;
    const endnotes = supportsFootnotes ? document.body.endnotes.load('items') : null;
    const main = document.body.getRange('Content').load('text');
    await context.sync();
    const stories = [{ id: 'body', label: 'Body', range: main }];
    function append(id, label, body) {
      stories.push({ id, label, range: body.getRange('Content').load('text') });
    }
    for (const [index, section] of sections.items.entries()) {
      for (const [type, label] of [['Primary', ''], ['FirstPage', 'first page'], ['EvenPages', 'even pages']]) {
        const suffix = [sections.items.length > 1 ? `section ${index + 1}` : '', label].filter(Boolean).join(', ');
        append(`header-${index}-${type}`, suffix ? `Header · ${suffix}` : 'Header', section.getHeader(type));
        append(`footer-${index}-${type}`, suffix ? `Footer · ${suffix}` : 'Footer', section.getFooter(type));
      }
    }
    if (footnotes?.items.length) append('footnotes', 'Footnotes', document.getFootnoteBody());
    if (endnotes?.items.length) append('endnotes', 'Endnotes', document.getEndnoteBody());
    if (stories.length > 1) await context.sync();
    let text = '';
    const included = [];
    for (const story of stories) {
      if (story.id !== 'body' && !story.range.text.trim()) continue;
      if (included.length) text += '\r\r';
      included.push({ ...story, start: text.length, text: story.range.text });
      text += story.range.text;
    }
    return { text, stories: included };
  }

  async function withTarget(snapshot, issue, action) {
    return edit(async context => {
      if (snapshot.stories) {
        const fresh = await reviewDocumentRanges(context);
        const source = snapshot.stories.find(item => issue.start >= item.start &&
          issue.start + issue.original.length <= item.start + item.text.length);
        const story = fresh.stories.find(item => item.id === source?.id);
        if (fresh.text !== snapshot.text || !story || story.start !== source.start || story.text !== source.text) throw new Error(changed);
        const target = await findRange(context, story.range, story, { ...issue, start: issue.start - story.start });
        await action(target, context);
        await context.sync();
        return;
      }
      const root = rootFor(context, snapshot.scope);
      const current = await readRange(context, root, snapshot.scope);
      if (current.text !== snapshot.text || current.offset !== snapshot.offset) throw new Error(changed);
      const entireSelection = snapshot.scope === 'selection' && issue.start === 0 && issue.original === root.text;
      const range = entireSelection ? root : await findRange(context, root, snapshot, issue);
      await action(range, context);
      await context.sync();
    });
  }

  return {
    isWord: true,
    supportsFootnotes,
    supportsTrackedEdits,
    annotations: office.context.requirements.isSetSupported('WordApi', '1.7')
      ? nativeAnnotations(edit,office.context.requirements.isSetSupported('WordApi','1.8')) : null,
    read(scope) {
      return word.run(context => readRange(context, rootFor(context, scope), scope));
    },
    async readReviewDocument() {
      try { return await word.run(async context => {
        const { text, stories } = await reviewDocumentRanges(context);
        return { scope: 'document', text, stories: stories.map(({ id, label, start, text }) => ({ id, label, start, text })) };
      }); } catch {
        const snapshot = await word.run(context => readRange(context, rootFor(context, 'document'), 'document'));
        return { ...snapshot, notice: 'Word exposed the main body for this document. Additional text areas could not be read.' };
      }
    },
    readSelectionForTools() {
      return word.run(context => readRange(context, rootFor(context, 'selection'), 'selection'));
    },
    onSelectionChanged(listener) {
      const document = office.context.document;
      const event = office.EventType.DocumentSelectionChanged;
      document.addHandlerAsync(event, listener, result => {
        if (result.status !== office.AsyncResultStatus.Succeeded) return;
        window.addEventListener('pagehide', () => document.removeHandlerAsync(event, { handler: listener }), { once: true });
      });
    },
    passage() {
      return word.run(readPassage);
    },
    async passageContext(snapshot, issue) {
      if (!Number.isSafeInteger(snapshot.offset)) return {};
      try {
        return await word.run(async context => {
          const body = rootFor(context, 'document').load('text');
          const current = await readPassage(context);
          return currentPassageContext(body.text, snapshot, issue, current);
        });
      } catch { return {}; } // Context is optional when Word cannot expose the body.
    },
    locate(snapshot, issue) {
      return withTarget(snapshot, issue, range => range.select());
    },
    replaceReview(snapshot,edits,{track=false}={}){
      const readStories=snapshot.stories?reviewDocumentRanges:async context=>{
        const range=rootFor(context,'document').load('text');
        await context.sync();
        return {text:range.text,stories:[{start:0,id:'body',text:range.text,range}]};
      };
      return edit(context=>writeReviewRanges(context,snapshot,edits,readStories,track&&supportsTrackedEdits));
    },
    replace(snapshot, issue, replacement, { track = false, selectChange = false } = {}) {
      return withTarget(snapshot, issue, (range, context) => {
        const change = async () => {
          if (replacement && snapshot.scope === 'selection' && /[\r\n]/.test(issue.original)) {
            await replaceSelectedParagraphText(context, range, issue.original, replacement);
          } else if (replacement === '') range.delete();
          else {
            const inserted=range.insertText(replacement, 'Replace');
            if(selectChange)inserted.select();
          }
        };
        return track && supportsTrackedEdits ? applyTrackedEdit(context, change) : change();
      });
    },
    insert(text, html) {
      return edit(async context => {
        const position = context.document.getSelection().getRange('End');
        if (html) position.insertHtml(html, 'After');
        else position.insertText(text, 'After');
        await context.sync();
      });
    },
    insertFootnote(text, html) {
      return edit(async context => {
        const position = context.document.getSelection().getRange('End');
        const note = position.insertFootnote(html ? '' : text);
        if (html) note.body.insertHtml(html, 'Start');
        await context.sync();
      });
    },
    getData(key) { return settings.get(key); },
    saveData(key, value) { return update(key, () => value); },
    history() { return settings.get(historyKey) ?? []; },
    record(entry) { return update(historyKey, previous => [...(previous ?? []), entry].slice(-100)); }
  };
}

export function previewDocument(textarea) {
  const selection = () => ({ start: textarea.selectionStart, end: textarea.selectionEnd });
  function read(scope) {
    const { start, end } = selection();
    if (scope === 'selection') return { scope, text: textarea.value.slice(start, end), base: start };
    if (scope === 'paragraph') {
      const base = start > 0 ? textarea.value.lastIndexOf('\n', start - 1) + 1 : 0;
      const next = textarea.value.indexOf('\n', end);
      return { scope, text: textarea.value.slice(base, next < 0 ? undefined : next), base };
    }
    return { scope: 'document', text: textarea.value, base: 0 };
  }
  function readPassage() {
    const selected = read('selection');
    if (selected.text.trim()) return { snapshot: selected, issue: { original: selected.text, start: 0 } };
    if (selected.text) throw new Error('Select a passage with text or collapse the selection inside a sentence.');
    const snapshot = read('paragraph');
    const issue = sentenceAt(snapshot.text, selection().start - snapshot.base);
    if (!issue) throw new Error('Place the cursor in a sentence or select a passage.');
    return { snapshot, issue };
  }
  async function withTarget(snapshot, issue, action) {
    const current = read(snapshot.scope);
    if (current.text !== snapshot.text || current.base !== snapshot.base ||
        current.text.slice(issue.start, issue.start + issue.original.length) !== issue.original) throw new Error(changed);
    const start = current.base + issue.start;
    textarea.closest('details').open = true;
    action(start, start + issue.original.length);
    textarea.focus({ preventScroll: true });
  }
  return {
    isWord: false,
    supportsFootnotes: false,
    async read(scope) { return read(scope); },
    onSelectionChanged(listener) {
      for (const event of ['select', 'input', 'keyup', 'pointerup']) textarea.addEventListener(event, listener);
    },
    async passage() { return readPassage(); },
    async passageContext(snapshot, issue) {
      try { return currentPassageContext(textarea.value, snapshot, issue, readPassage()); }
      catch { return {}; }
    },
    locate(snapshot, issue) {
      return withTarget(snapshot, issue, (start, end) => textarea.setSelectionRange(start, end));
    },
    replace(snapshot, issue, replacement) {
      return withTarget(snapshot, issue, (start, end) => textarea.setRangeText(replacement, start, end, 'end'));
    },
    async insert(text) {
      const end = textarea.selectionEnd;
      textarea.setRangeText(text, end, end, 'end');
      textarea.closest('details').open = true;
    },
    getData(key) {
      try { return JSON.parse(localStorage.getItem(key)); }
      catch { return null; }
    },
    async saveData(key, value) { localStorage.setItem(key, JSON.stringify(value)); },
    history() { return this.getData(historyKey) ?? []; },
    record(entry) { return this.saveData(historyKey, [...this.history(), entry].slice(-100)); }
  };
}

export async function connectDocument(textarea) {
  if (location.protocol === 'http:' || new URLSearchParams(location.search).has('preview')) return previewDocument(textarea);
  const status = await new Promise(resolve => {
    const timeout = setTimeout(() => resolve(null), 12000);
    const finish = data => { clearTimeout(timeout); resolve(data); };
    const script = document.createElement('script');
    script.src = 'https://officeapis.public.onecdn.static.microsoft/1/office.js';
    script.onerror = () => finish(null);
    script.onload = () => {
      if (!window.Office) return finish(null);
      window.Office.onReady().then(finish, () => finish(null));
    };
    document.head.append(script);
  });
  if (status?.host === window.Office?.HostType.Word && window.Word) return wordDocument();
  return previewDocument(textarea);
}
