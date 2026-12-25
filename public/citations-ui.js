import { $, activityMessage, api, button, copyText, el, message, resultCard, run, safeLink, label, setCopy, translate, wording } from './ui.js';

const storageKey = 'isogrammer-citations-v1';
const labels = { apa: 'References', mla: 'Works Cited', chicago: 'References', 'chicago-notes': 'Bibliography' };
const allowed = new Set(['I', 'EM', 'B', 'STRONG', 'SUP', 'SUB', 'SPAN', 'DIV']);

function citationHtml(html) {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const container = el('div');
  function append(parent, node) {
    if (node.nodeType === Node.TEXT_NODE) return parent.append(document.createTextNode(node.textContent));
    if (node.nodeType !== Node.ELEMENT_NODE || ['SCRIPT', 'STYLE', 'IFRAME', 'IMG', 'SVG', 'MATH'].includes(node.tagName)) return;
    let rendered = parent;
    if (node.tagName === 'A') {
      const link = safeLink(node.getAttribute('href'), node.textContent);
      if (link) return parent.append(link);
    } else if (allowed.has(node.tagName)) {
      rendered = el(node.tagName.toLowerCase());
      for (const [property, values] of Object.entries({ fontStyle: ['italic', 'normal'], fontWeight: ['bold', 'normal'], fontVariant: ['small-caps', 'normal'] })) {
        if (values.includes(node.style[property])) rendered.style[property] = node.style[property];
      }
      parent.append(rendered);
    }
    for (const child of node.childNodes) append(rendered, child);
  }
  for (const node of parsed.body.childNodes) append(container, node);
  return container;
}

function manualSource(form) {
  const data = Object.fromEntries(new FormData(form));
  const source = Object.fromEntries(Object.entries(data).filter(([, value]) => value.trim()).map(([key, value]) => [key, value.trim()]));
  if (source.issued) source.issued = { 'date-parts': [source.issued.split('-').map(Number)] };
  if (source.author) source.author = source.author.split(/\r?\n/).filter(line => line.trim()).map(line => {
    const [family, given] = line.split('|').map(word => word.trim());
    return given === undefined ? { literal: family } : { family, given };
  });
  return source;
}

export function initCitations(documentHost, record) {
  const saved = documentHost.getData(storageKey) ?? [];
  let items = Array.isArray(saved) ? saved.slice(0, 100) : [];
  let formatted;
  let pending = 0;
  let locatorTimer;
  let mutations = Promise.resolve();
  const lookup = $('citation-lookup');
  const manual = $('citation-manual-form');
  const matches = $('citation-matches');
  const style = $('citation-style');
  const select = $('citation-source');
  const output = $('citation-output');
  const insert = $('insert-citation');
  const insertList = $('insert-references');

  function mutate(action) {
    const result = mutations.then(action);
    mutations = result.catch(() => {});
    return result;
  }

  async function refresh() {
    const request = ++pending;
    formatted = undefined;
    insert.disabled = insertList.disabled = true;
    output.replaceChildren();
    $('citation-library').hidden = !items.length;
    if (!items.length) return;
    const activeIndex = Number(select.value);
    const selectedStyle = style.value;
    try {
      const result = await api('citations/format', { style: selectedStyle, items, activeIndex, locator: $('citation-page').value });
      if (request !== pending) return;
      const inText = citationHtml(result.inText);
      const entries = result.references.map(citationHtml);
      const card = resultCard(result.note ? label('Footnote citation', '脚注引文') : label('In-text citation', '正文引文'));
      inText.classList.add('citation-entry');
      card.append(inText);
      const bibliography = el('details', 'section-card');
      const heading = labels[selectedStyle];
      bibliography.append(el('summary', '', label(`${heading} (${entries.length})`, `${translate(wording(heading), 'zh-CN')}（${entries.length}）`)));
      for (const entry of entries) {
        entry.classList.add('citation-entry', 'form-inner');
        bibliography.append(entry);
      }
      output.replaceChildren(card, bibliography);
      formatted = { inText, entries, heading, note: result.note };
      setCopy(insert, result.note ? (documentHost.supportsFootnotes ? label('Insert footnote', '插入脚注') : label('Copy footnote', '复制脚注')) : label('Insert citation', '插入引文'));
      insert.disabled = !inText.textContent;
      insertList.disabled = !entries.length;
    } catch (error) {
      if (request === pending) message(error.message, true);
    }
  }

  function updateOptions(index = 0) {
    select.replaceChildren(...items.map((item, i) => {
      const option = el('option', '', item.title);
      option.value = i;
      return option;
    }));
    select.value = index;
    return refresh();
  }

  async function add(source) {
    const existing = items.findIndex(item => (source.DOI && item.DOI?.toLowerCase() === source.DOI.toLowerCase()) ||
      (source.URL && item.URL === source.URL && item.title === source.title));
    if (existing >= 0) return updateOptions(existing);
    if (items.length >= 100) throw new Error('Remove a source before adding another.');
    await api('citations/format', { style: style.value, items: [source], activeIndex: 0 });
    const updated = [...items, source];
    await documentHost.saveData(storageKey, updated);
    items = updated;
    await updateOptions(items.length - 1);
  }

  lookup.addEventListener('submit', event => {
    event.preventDefault();
    void run(lookup.querySelector('button'), async () => {
      matches.replaceChildren();
      const { items: found } = await api('citations/lookup', { query: $('citation-query').value });
      if (!found.length) matches.append(el('p', 'empty', label('No Crossref results. Try a DOI or enter the source manually.', 'Crossref 没有找到结果。请尝试输入 DOI 或手动添加来源。')));
      for (const source of found) {
        const card = resultCard(source.title);
        const names = source.author.slice(0, 3).map(item => item.family ?? item.literal).join(', ');
        const date = source.issued?.['date-parts']?.[0]?.[0];
        card.append(el('p', 'hint', [names, date, source.DOI].filter(Boolean).join(' · ')));
        card.append(button(label('Add to reference list', '添加到参考文献列表'), 'secondary', event => run(event.currentTarget, () => mutate(() => add(source)), label('Adding…', '正在添加…'))));
        matches.append(card);
      }
    }, label('Finding…', '正在查找…'));
  });

  $('research-citations').addEventListener('click', event => run(event.currentTarget, async () => {
    const { text } = await documentHost.read('selection');
    if (!text.trim()) throw new Error('Select a passage in the document to match it against the research library.');
    const { papers } = await api('citation-finder', { text });
    matches.replaceChildren();
    if (!papers.length) {
      matches.append(el('p', 'empty', label('No indexed papers matched the terminology in this selection.', '没有找到与所选文字中的术语匹配的论文。')));
      return;
    }
    matches.append(el('p', 'hint', label('Papers are matched by topic. Check the source before citing it as evidence.', '系统按主题匹配论文。引用前请核对论文能否支撑相关论述。')));
    for (const paper of papers) {
      const card = resultCard(paper.title);
      const link = safeLink(`https://doi.org/${paper.doi}`, `${paper.journal} · ${paper.citation}`);
      if (link) card.append(link);
      card.append(el('p', 'hint', paper.terms.join(' · ')));
      card.append(button(label('Add to reference list', '添加到参考文献列表'), 'secondary', event => run(event.currentTarget, async () => {
        const { items } = await api('citations/lookup', { query: paper.doi });
        if (!items.length) throw new Error('Source metadata is unavailable. You can enter it manually.');
        await mutate(() => add(items[0]));
      }, label('Adding…', '正在添加…'))));
      matches.append(card);
    }
  }, label('Matching…', '正在匹配…')));

  manual.addEventListener('submit', event => {
    event.preventDefault();
    void run(manual.querySelector('button'), async () => {
      const source = manualSource(manual);
      await mutate(() => add(source));
      manual.reset();
      $('manual-citation').open = false;
    }, label('Saving…', '正在保存…'));
  });
  style.addEventListener('change', refresh);
  select.addEventListener('change', refresh);
  $('citation-page').addEventListener('input', () => {
    clearTimeout(locatorTimer);
    pending++;
    insert.disabled = insertList.disabled = true;
    locatorTimer = setTimeout(refresh, 220);
  });
  $('remove-source').addEventListener('click', event => run(event.currentTarget, async () => {
    const source = items[Number(select.value)];
    await mutate(async () => {
      const index = items.indexOf(source);
      if (index < 0) return;
      const updated = items.filter(item => item !== source);
      await documentHost.saveData(storageKey, updated);
      items = updated;
      await updateOptions(Math.max(0, Math.min(index, items.length - 1)));
    });
  }));

  insert.addEventListener('click', async () => {
    if (!formatted || insert.disabled) return;
    const { inText, note } = formatted;
    try {
      if (note && !documentHost.supportsFootnotes) {
        await copyText(inText.textContent);
        return;
      }
      if (note) await documentHost.insertFootnote(inText.textContent, inText.innerHTML);
      else await documentHost.insert(` ${inText.textContent}`, `&nbsp;${inText.innerHTML}`);
      const saved = await record(note ? 'Footnote' : 'Citation', inText.textContent);
      message(note ? activityMessage('Footnote inserted.', '已插入脚注。', saved) : activityMessage('Citation inserted.', '已插入引文。', saved));
    } catch (error) { message(error.message, true); }
  });
  insertList.addEventListener('click', async () => {
    if (!formatted || insertList.disabled) return;
    const { entries, heading } = formatted;
    const list = el('div');
    const title = el('p', '', heading);
    title.style.fontWeight = 'bold';
    list.append(title);
    for (const entry of entries) {
      const reference = el('p');
      reference.style.marginLeft = '0.5in';
      reference.style.textIndent = '-0.5in';
      const content = entry.firstElementChild?.className === '' && entry.firstElementChild?.tagName === 'DIV' ? entry.firstElementChild : entry;
      reference.append(...[...content.childNodes].map(node => node.cloneNode(true)));
      list.append(reference);
    }
    const text = `${heading}\n${entries.map(entry => entry.textContent.trim()).join('\n')}`;
    try {
      await documentHost.insert(`\n\n${text}\n`, `<p></p>${list.innerHTML}`);
      const saved = await record('Bibliography', text);
      message(activityMessage('Reference list inserted.', '已插入参考文献。', saved));
    } catch (error) { message(error.message, true); }
  });
  if (items.length) void updateOptions();
}
