import { isActionableReview, reviewReplacements } from './analysis.js';

const markColors = { Spelling: 'Red', Grammar: 'Red', Punctuation: 'Red', Terminology: 'Green', Style: 'Berry', Tone: 'Lavender' };
const maximumMarks = 100;

export function annotationGroups(bodyText, paragraphs, snapshot, issues, limit = maximumMarks, allowPopupActions = true) {
  if (snapshot?.stories?.[0]?.id === 'body') snapshot = { scope: 'document', text: snapshot.stories[0].text };
  const offset = snapshot?.scope === 'document' ? 0 : snapshot?.offset;
  if (!Number.isInteger(offset) || offset < 0 || bodyText.slice(offset, offset + snapshot.text.length) !== snapshot.text ||
      (snapshot.scope === 'document' && bodyText !== snapshot.text)) return [];

  const groups = [];
  const eligible = issues.filter(issue => (isActionableReview(issue)||issue.note&&issue.original&&issue.message) && Number.isInteger(issue.start) && issue.start >= 0 &&
    snapshot.text.slice(issue.start, issue.start + issue.original.length) === issue.original)
    .map(issue=>{
      const {start,end}=issue.mark??{};
      const mark=Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start>=issue.start&&end>start&&end<=issue.start+issue.original.length;
      return {issue,start:mark?start:issue.start,length:mark?end-start:issue.original.length};
    }).sort((a,b)=>a.start-b.start||a.length-b.length);
  let cursor = 0;
  let issueIndex = 0;
  let count = 0;

  for (const paragraph of paragraphs) {
    if (count >= limit || issueIndex >= eligible.length) break;
    const text = paragraph.text.replace(/[\r\n\u0007]+$/, '');
    if (!text) continue;
    const start = bodyText.indexOf(text, cursor);
    if (start < 0 || /[^\r\n\u0007]/.test(bodyText.slice(cursor, start))) break;
    cursor = start + text.length;
    const proposals = [];
    let previousEnd = start;
    while (issueIndex < eligible.length && count < limit) {
      const {issue,start:from,length}=eligible[issueIndex];
      const markStart = from + offset;
      if (markStart >= cursor) break;
      issueIndex++;
      const end = markStart + length;
      if (markStart < previousEnd || end > cursor) continue;
      // A sentence-sized replacement must never be inserted into just the marked word.
      const suggestions = issue.note||length!==issue.original.length?[]:
        reviewReplacements(issue).filter(value => value.trim() && value.length <= 240).slice(0, 3);
      const critique = { colorScheme: issue.note?'Berry':issue.mark?'Red':markColors[issue.category] ?? 'Blue', start: markStart - start, length };
      if (allowPopupActions && suggestions.length) critique.popupOptions = { brandingTextResourceId: 'Open.Label', titleResourceId: 'Group.Label',
        subtitleResourceId: 'Open.Description', suggestions };
      proposals.push({ issue, critique, suggestions });
      previousEnd = end;
      count++;
    }
    if (proposals.length) groups.push({ paragraph, proposals });
  }
  return groups;
}

export function nativeAnnotations(edit, supportsPopup = true) {
  const known = new Map();
  let callbacks = {};
  let listeners;
  let request = 0;

  async function register(context) {
    if (listeners) return;
    const document = context.document;
    const focus = (event, clicked) => { const item = known.get(event.id); if (item) callbacks.focus?.(item.issue, clicked); };
    const popup = event => {
      const item = known.get(event.id);
      if (!item || item.handled) return;
      if (String(event.action).toLowerCase() === 'accept') {
        if (!item.suggestions.includes(event.critiqueSuggestion)) return;
        item.handled = true;
        void callbacks.accept?.(item.snapshot, item.issue, event.critiqueSuggestion);
      } else if (['reject', 'dismiss'].includes(String(event.action).toLowerCase())) {
        item.handled = true;
        callbacks.dismiss?.(item.issue);
      }
    };
    const removed = event => {
      // Popup action and removal can be delivered in either order.
      for (const id of event.ids ?? []) {
        const item = known.get(id);
        if (item) setTimeout(() => { if (known.get(id) === item) known.delete(id); }, 250);
      }
    };
    const registrations = [document.onAnnotationClicked.add(event => focus(event, true)), document.onAnnotationHovered.add(event => focus(event, false)),
      document.onAnnotationRemoved.add(removed)];
    if(supportsPopup)registrations.push(document.onAnnotationPopupAction.add(popup));
    await context.sync();
    listeners = registrations;
  }

  return {
    onAction(handlers) { callbacks = handlers; },
    update(snapshot, issues, isCurrent = () => true, allowPopupActions = true) {
      const revision = ++request;
      return edit(async context => {
        if (revision !== request || !isCurrent()) return 0;
        const body = context.document.body.getRange('Content');
        const paragraphs = context.document.body.paragraphs;
        body.load('text');
        paragraphs.load('items/text,items/uniqueLocalId');
        await context.sync();
        if (revision !== request || !isCurrent()) return 0;
        const registeredParagraphs = new Set([...known.values()].map(item => item.paragraphId));
        if (registeredParagraphs.size) {
          const collections = paragraphs.items.filter(paragraph => registeredParagraphs.has(paragraph.uniqueLocalId))
            .map(paragraph => paragraph.getAnnotations().load('items/id'));
          if (collections.length) {
            await context.sync();
            for (const collection of collections) for (const item of collection.items) {
              if (known.has(item.id)) item.delete();
            }
            await context.sync();
          }
          known.clear();
        }
        if (!snapshot || !issues.length || revision !== request || !isCurrent()) return 0;
        const groups = annotationGroups(body.text, paragraphs.items, snapshot, issues, maximumMarks, supportsPopup && allowPopupActions);
        if (!groups.length) return 0;
        const originalText = body.text;
        await register(context);
        body.load('text');
        await context.sync();
        if (body.text !== originalText || revision !== request || !isCurrent()) return 0;
        const commands = groups.map(({ paragraph, proposals }) => ({ paragraph, proposals,
          ids: paragraph.insertAnnotations({ critiques: proposals.map(proposal => proposal.critique) }) }));
        await context.sync();
        for (const { paragraph, proposals, ids } of commands) {
          for (const [index, id] of ids.value.entries()) {
            if (proposals[index]) known.set(id, { ...proposals[index], snapshot, paragraphId: paragraph.uniqueLocalId });
          }
        }
        return known.size;
      });
    }
  };
}
