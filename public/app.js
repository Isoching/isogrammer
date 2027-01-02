import { compareSources, filterSuggestions, reviewReplacements, translationDirection, words, writingStats } from './analysis.js';
import { initCitations } from './citations-ui.js';
import { connectDocument, reviewPlan, wordEditParts } from './document.js';
import { readCounts, resetCounts } from './edit-preferences.js';
import { inspectConsistency, inspectSubmission } from './manuscript-checks.js';
import { refereeNotes, spansFor, rebaseQuestions, markSegments, academicVerbs, editableProse, inProse, preservesReviewTerms } from './referee.js';
import { remainingSuggestions, wordDiff } from './review-diff.js';
import { initSelectionTools } from './selection-tools.js';
import { initUpdates } from './updates.js';
import { groupSentenceSuggestions, reviewBatches, reviewSentences } from './sentence-review.js';
import { manuscriptBatches, firstChange } from './manuscript-engine.js';
import { inspectTenseConsistency } from './tense-check.js';
import { $, activityMessage, api, button, copyText, el, message, resultCard, run, safeLink, uiError,
  interfaceLanguage, label, setCopy, setInterfaceLanguage, translate, wording } from './ui.js';

const profileKey = 'isogrammer-profile-v1';
const scanKey = 'isogrammer-last-scan-v1';
const snippetsKey = 'isogrammer-snippets-v1';
const editingModeKey = 'isogrammer-editing-mode-v1';
const inlineKey = 'isogrammer-inline-v1';
const trackedEditsKey = 'isogrammer-tracked-edits-v1';
const automaticReviewKey = 'isogrammer-automatic-review-v1';
const autoOpenKey = 'Office.AutoShowTaskpaneWithDocument';
const defaults = { dialect: 'en-US', tone: 'Natural', audience: '', style: '', dictionary: [], styleRules: '', hiddenGroups: [],
  excludeQuotes: true, learnEdits: true, cloudContext: false };
let profile = defaults;
try { profile = { ...defaults, ...JSON.parse(localStorage.getItem(profileKey)) }; } catch { /* Use default preferences. */ }
let capabilities = {};
let activePanel = 'review';
let review;
let reviewBusy = false;
let pendingEdits = 0;
let reviewRevision = 0;
let pendingModel;
let modelTimer;
let modelInFlight = false;
let automaticModelRequest, activeModelRequest;
let interactivePassageBusy = false;
let previewChanged = true;
let lastLiveText;
let documentHost;
let currentScan;
let originalityVersion = 0;
let currentSuggestion;
let lastWordEdit;
let tenseCheck;
let visibleSuggestions = [];
let markRevision = 0;
let markTimer;
let selectionTools;
const modelBatches = new Map();
const ignored = new Set();
const tabs = [...document.querySelectorAll('[role="tab"]')];
const modePicker = $('review-mode');
const sectionPicker = $('review-section');
const scopePicker = $('review-scope');
try {
  const savedMode = localStorage.getItem(editingModeKey);
  if ([...modePicker.options].some(option => option.value === savedMode)) modePicker.value = savedMode;
} catch { /* Use academic polish. */ }

function switchPanel(target) {
  activePanel = target;
  for (const tab of tabs) {
    const current = tab.dataset.panel === target;
    tab.setAttribute('aria-selected', String(current));
    tab.tabIndex = current ? 0 : -1;
    $(`panel-${tab.dataset.panel}`).hidden = !current;
  }
  message();
  if (target === 'originality') updateHistory();
  if (target === 'review') void liveReview();
}

tabs.forEach((tab, index) => {
  tab.addEventListener('click', () => switchPanel(tab.dataset.panel));
  tab.addEventListener('keydown', event => {
    const key = event.key;
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
    event.preventDefault();
    const next = key === 'Home' ? 0 : key === 'End' ? tabs.length - 1 :
      (index + (key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    tabs[next].focus();
    switchPanel(tabs[next].dataset.panel);
  });
});

function setUsage(usage) {
  if (!usage) return;
  const [used, limit] = [usage.used, usage.limit].map(count => count.toLocaleString('en'));
  setCopy($('usage'), label(`${used} of ${limit} generations used this month`, `本月已使用 ${used} / ${limit} 次生成额度`));
}

function applyCapabilities() {
  const version=document.querySelector('meta[name="isogrammer-version"]').content;
  const engine=capabilities.remote?label('Windows host','Windows 主机'):
    capabilities.localModel||capabilities.academicProvider||label('Local rules','本地规则');
  setCopy($('review-engine'),label('v'+version+' · '+translate(engine,'en'),'v'+version+' · '+translate(engine,'zh-CN')));
  document.querySelectorAll('[data-ai]').forEach(control => { control.disabled = !capabilities.ai; });
  updateReviewControls();
  if (capabilities.corpus) {
    const { terms, patterns, papers, journals } = capabilities.corpus;
    setCopy($('corpus-counts'), label(`${papers} indexed papers · ${terms} terms · ${patterns} sentence patterns`,
      `${papers} 篇论文 · ${terms} 个术语 · ${patterns} 个句式`));
    for (const group of journals ?? []) {
      const option = el('option', '', group);
      option.value = group;
      $('corpus-journal').append(option);
    }
  }
  document.querySelectorAll('[data-ai-note]').forEach(note => {
    setCopy(note, capabilities.remote ? label('Uses Ollama on your Windows host.', '使用 Windows 主机上的 Ollama。') :
      capabilities.academicProvider === 'Ollama' ? label('Uses Ollama on this computer.', '使用此电脑上的 Ollama。') :
      capabilities.ai ? label('Sends your instructions, chosen text and preferences to OpenAI.', '会将你的写作要求、所选文字和写作偏好发送给 OpenAI。') : label('Configure Ollama or OpenAI to enable this tool.', '配置 Ollama 或 OpenAI 后即可使用此工具。'));
  });
  $('detect-ai').disabled = !capabilities.detection;
  $('scan-web').disabled = !capabilities.plagiarism;
  $('citation-check-option').hidden = !capabilities.plagiarism;
  const onlineNotice = capabilities.sandbox ?
    label('Sends this text to Copyleaks. Sandbox mode returns sample results.', '会将文字发送给 Copyleaks。沙盒模式返回示例结果。') :
    label('Sends this text to Copyleaks.', '会将文字发送给 Copyleaks。');
  setCopy($('cloud-originality-status'), !capabilities.detection ? label('Set up Copyleaks to enable online checks.', '配置 Copyleaks 后即可进行在线检查。') :
    capabilities.plagiarism ? onlineNotice :
      label('AI detection sends text to Copyleaks. Web similarity also requires a public callback.', 'AI 检测会将文字发送给 Copyleaks。网页查重还需要公开的回调地址。'));
  setCopy($('provider-status'), capabilities.remote ? label('Windows host', 'Windows 主机') :
    capabilities.academicProvider === 'Ollama' ? label('Local model configured', '已配置本地模型') :
    capabilities.academicProvider === 'OpenAI' ? 'OpenAI' : label('Local academic review', '本地学术校对'));
  setUsage(capabilities.usage);
}

function updateReviewControls() {
  const general = modePicker.value === 'general';
  const provider = capabilities.academicProvider ?? (capabilities.ai ? 'OpenAI' : null);
  sectionPicker.disabled = general;
  $('run-ai-review').disabled = !provider;
  setCopy($('run-ai-review'), scopePicker.value === 'document' ? label('Polish document', '全文润色') : label('Model review', '模型校对'));
  $('auto-model-label').hidden = provider !== 'Ollama' || scopePicker.value !== 'document';
  setCopy($('ai-review-status'), capabilities.remote ? label('Review sends text to your Windows host.', '校对内容会发送到 Windows 主机。') :
    provider === 'Ollama' ? label('Model review uses Ollama on this computer.', '模型校对使用此电脑上的 Ollama。') :
    provider === 'OpenAI' ? label('Model review sends the chosen text and preferences to OpenAI.', '模型校对会将所选文字和写作偏好发送给 OpenAI。') :
      label('Configure a local Ollama model for automatic sentence polish.', '配置本地 Ollama 模型后即可自动逐句润色。'));
}

function saveProfile(next) {
  localStorage.setItem(profileKey, JSON.stringify(next));
  updateProfile(next);
}

function updateProfile(next) {
  profile = next;
  selectionTools?.preferencesChanged();
  lastLiveText = undefined;
  previewChanged = true;
  renderDialect();
}

window.addEventListener('storage', event => {
  if (event.key !== profileKey && event.key !== null) return;
  try { updateProfile({ ...defaults, ...JSON.parse(event.newValue) }); }
  catch { updateProfile(defaults); }
  if (dialog.open) dialog.close();
});

const dialectButtons = [...$('quick-dialect').querySelectorAll('[data-dialect]')];
function renderDialect() {
  for (const control of dialectButtons) control.setAttribute('aria-pressed', String(control.dataset.dialect === profile.dialect));
}
renderDialect();
for (const control of dialectButtons) control.addEventListener('click', () => {
  if (control.dataset.dialect === profile.dialect) return;
  try {
    saveProfile({ ...profile, dialect: control.dataset.dialect });
    reviewOptionsChanged();
    const british = profile.dialect === 'en-GB';
    message(label(`Writing English set to ${british ? 'British' : 'American'} English.`, `写作英语已切换为${british ? '英式' : '美式'}英语。`));
  } catch { message(label('This browser could not save your preferences.', '无法保存写作偏好。'), true); }
});

const dialog = $('settings-dialog');
const settings = $('settings-form');
const languagePicker = $('interface-language');
languagePicker.value = interfaceLanguage();
languagePicker.addEventListener('change', () => {
  const saved = setInterfaceLanguage(languagePicker.value);
  if (!saved) message(label('The interface language could only be changed for this session.', '界面语言已切换，仅在本次会话中生效。'), true);
});
function renderChoiceCounts() {
  const { minimal, concise, restructure } = readCounts();
  setCopy($('choice-counts'), label(`Light edits ${minimal} · Concise ${concise} · Recast ${restructure}`,
    `局部润色 ${minimal} · 精简 ${concise} · 重组 ${restructure}`));
  $('reset-choices').disabled = !minimal && !concise && !restructure;
}
$('reset-choices').addEventListener('click', () => {
  try { resetCounts(); renderChoiceCounts(); selectionTools?.preferencesChanged(); }
  catch { setCopy($('choice-counts'), label('Could not reset choice counts.', '无法清除改写偏好记录。')); }
});
const switches = ['excludeQuotes', 'learnEdits', 'cloudContext'];
$('show-settings').addEventListener('click', () => {
  $('cloud-context-label').hidden = capabilities.academicProvider !== 'OpenAI';
  renderChoiceCounts();
  for (const [key, value] of Object.entries(profile)) {
    if (switches.includes(key)) settings.elements[key].checked = Boolean(value);
    else if (settings.elements[key]) settings.elements[key].value = key === 'dictionary' ? value.join('\n') : value;
  }
  for (const control of settings.querySelectorAll('[name="group"]')) control.checked = !profile.hiddenGroups.includes(control.value);
  dialog.showModal();
});
$('cancel-settings').addEventListener('click', () => dialog.close());
settings.addEventListener('submit', event => {
  event.preventDefault();
  const values = Object.fromEntries(new FormData(settings));
  delete values.group;
  for (const name of switches) values[name] = Boolean(values[name]);
  values.hiddenGroups = [...settings.querySelectorAll('[name="group"]:not(:checked)')].map(control => control.value);
  values.dictionary = [...new Set(values.dictionary.split(/[,\n]/).map(word => word.trim()).filter(word => word && word.length <= 80))].slice(0, 300);
  try { saveProfile(values); dialog.close(); reviewOptionsChanged(); message(label('Writing preferences saved.', '已保存写作偏好。')); }
  catch { dialog.close(); message(label('This browser could not save your preferences.', '无法保存写作偏好。'), true); }
  void liveReview();
});

function updateHistory() {
  const host = $('activity-summary');
  const entries = documentHost?.history() ?? [];
  $('export-history').disabled = !entries.length;
  if (!entries.length) return host.replaceChildren(el('p', 'hint', label('No activity in this document yet.', '此文档暂无写作活动。')));
  const counts = new Map();
  for (const entry of entries) counts.set(entry.action, (counts.get(entry.action) ?? 0) + 1);
  const summary = locale => [...counts].map(([action, count]) => `${translate(wording(action), locale)} (${count})`).join(' · ');
  host.replaceChildren(el('p', 'hint', label(summary('en'), summary('zh-CN'))));
}

async function record(action, text) {
  try {
    await documentHost.record({ action, words: words(text).length, time: new Date().toISOString() });
    updateHistory();
    return true;
  } catch {
    return false;
  }
}

$('export-history').addEventListener('click', () => run($('export-history'), () => copyText(JSON.stringify({
  scope: 'Isogrammer actions only', entries: documentHost.history()
}, null, 2))));

async function readText(scope, max) {
  const snapshot = await documentHost.read(scope);
  if (!snapshot.text.trim()) throw new Error(scope === 'selection' ? 'Select text in the document first.' : 'The document does not contain text.');
  if (snapshot.text.length > max) throw uiError(`Select a passage under ${max.toLocaleString('en')} characters for this tool.`, `请选择少于 ${max.toLocaleString('en')} 个字符的文字。`);
  return snapshot;
}

function readReviewDocument() {
  return documentHost.readReviewDocument?.() ?? documentHost.read('document');
}

const consistencyLabels = {
  'abbreviation-conflict': label('Conflicting definitions', '缩写有多个定义'),
  'abbreviation-first-use': label('Used before definition', '缩写早于定义出现'),
  'spelling-variants': label('Mixed spellings', '拼写混用'),
  'unit-variants': label('Different units for the same metric', '同一指标使用了不同单位')
};
const metricLabels = { temperature: label('temperature', '温度'), pressure: label('pressure', '压力'),
  flow: label('volumetric flow', '体积流量'), length: label('reported size', '尺寸') };
const submissionLabels = {
  'figure-missing': label('No matching caption in this document', '当前文档未找到对应图表标题'),
  'citation-missing': label('Citation without a matching entry', '引文未匹配到参考文献'),
  'reference-unused': label('Reference without a matching citation', '参考文献未匹配到正文引文'),
  'reference-duplicate': label('Repeated reference number or author and year', '参考文献编号或作者与年份重复'),
  'doi-duplicate': label('Repeated DOI in the reference list', '参考文献列表中 DOI 重复'),
  'reference-list-unreadable': label('Reference format could not be identified', '未能识别参考文献格式')
};
const figureLabels = { figure: '图', table: '表', scheme: '示意图' };

function checkResult(snapshot, finding, heading, detail) {
  const card = resultCard(heading, detail, 'hint');
  const actions = el('div', 'button-row');
  for (const occurrence of finding.locations) {
    const text = occurrence.label ?? occurrence.original;
    actions.append(button(label(`Locate ${text}`, `定位 ${text}`), 'secondary', event => run(event.currentTarget,
      () => documentHost.locate(snapshot, occurrence), label('Locating…', '正在定位…'))));
  }
  card.append(actions);
  return card;
}

function initDocumentCheck({ control, output, inspect, describe, empty }) {
  $(control).addEventListener('click', event => run(event.currentTarget, async () => {
    const host = $(output);
    host.replaceChildren();
    const snapshot = await readReviewDocument();
    if (!snapshot.text.trim()) return host.append(el('p', 'hint', label('Add text before running this check.', '请先在文档中添加文字。')));
    const findings = inspect(snapshot.text);
    if (snapshot.notice) host.append(el('p', 'hint', wording(snapshot.notice)));
    if (!findings.length) return host.append(el('p', 'hint', empty));
    host.append(el('p', 'hint', label(`${findings.length} items to review`, `发现 ${findings.length} 项待核对`)));
    for (const finding of findings.slice(0, 50)) host.append(checkResult(snapshot, finding, ...describe(finding)));
    if (findings.length > 50) host.append(el('p', 'hint', label('Showing the first 50 items.', '显示前 50 项。')));
  }, label('Checking…', '正在检查…')));
}

initDocumentCheck({ control: 'run-consistency', output: 'consistency-results', inspect: inspectConsistency,
  describe: finding => [consistencyLabels[finding.type], finding.type === 'unit-variants' ? metricLabels[finding.key] : finding.key],
  empty: label('No abbreviation, spelling, or unit inconsistencies were found by these checks.', '本次检查未发现缩写、拼写或单位不一致。') });

initDocumentCheck({ control: 'run-submission', output: 'submission-results', inspect: inspectSubmission,
  describe: finding => {
    const title = submissionLabels[finding.type];
    if (finding.type === 'reference-list-unreadable') return [title, label(
      'Use a References or Bibliography heading with numbered or author–year entries to check citation links.',
      '要核对引文匹配，请使用“References”“Bibliography”或“参考文献”标题，并采用带编号或作者–年份的条目。')];
    if (finding.type === 'figure-missing') {
      const [kind, identifier] = finding.key.split(' ');
      return [title, label(`${kind[0].toUpperCase() + kind.slice(1)} ${identifier.toUpperCase()}`, `${figureLabels[kind]} ${identifier.toUpperCase()}`)];
    }
    return [title, finding.key];
  }, empty: label('These checks found no citation, reference, or caption mismatches.', '本次预检未发现引文、参考文献或图表编号不匹配。') });

function renderTenseResults() {
  if (!$('tense-panel').open || !tenseCheck) return;
  const host = $('tense-results');
  const { snapshot, issues } = tenseCheck;
  host.replaceChildren();
  if (!issues.length) {
    host.append(el('p', 'hint', snapshot.text.trim() ? label('No tense inconsistencies were detected.', '本次检查未发现时态不一致。') :
      label('Add English text before checking tenses.', '请先在文档中输入英文。')));
    return;
  }
  for (const issue of issues.slice(0, 50)) {
    const card = resultCard(issue.severity === 'error' ? label('Tense error', '时态错误') : label('Tense warning', '时态提醒'), issue.context);
    card.classList.add('tense-issue', issue.severity);
    if (issue.evidence) card.append(el('p', 'hint', issue.evidenceKind === 'time'
      ? label(`Earlier time expression · ${issue.evidence}`, `前文时间表达 · ${issue.evidence}`)
      : label(`Earlier verb · ${issue.evidence}`, `前文动词 · ${issue.evidence}`)));
    card.append(reviewEditor(snapshot, issue, undefined, async (target, suggestion, replacement) => {
      await applyReviewEdit(target, suggestion, replacement);
      updateTenseCheck(await readReviewDocument());
    }).editor);
    host.append(card);
  }
  if (issues.length > 50) host.append(el('p', 'hint', label('Showing the first 50 items.', '显示前 50 项。')));
}

function updateTenseCheck(snapshot, units) {
  if (tenseCheck?.snapshot.text === snapshot.text) return;
  const issues = inspectTenseConsistency(snapshot.text, units);
  tenseCheck = { snapshot, issues };
  const errors = issues.filter(issue => issue.severity === 'error').length;
  const warnings = issues.length - errors;
  const count = $('tense-count');
  count.hidden = !issues.length;
  count.classList.toggle('error', Boolean(errors));
  count.classList.toggle('warning', !errors && Boolean(warnings));
  setCopy(count, label(`${errors} ${errors === 1 ? 'error' : 'errors'}, ${warnings} ${warnings === 1 ? 'warning' : 'warnings'}`, `${errors} 项错误，${warnings} 项提醒`));
  renderTenseResults();
}

$('tense-panel').addEventListener('toggle', renderTenseResults);
$('run-tense').addEventListener('click', event => run(event.currentTarget, async () => {
  updateTenseCheck(await readReviewDocument());
}, label('Checking tenses…', '正在检查时态…')));

function currentIssueKey(issue) {
  return JSON.stringify([issue.rule, issue.original, issue.start]);
}

function chosenReviewChange(issue, replacement) {
  return issue.changes?.find(change => change.replacement === replacement) ??
    { category: issue.category, source: issue.source, messages: [issue.message] };
}

function issueExplanation(issue, replacement) {
  if(issue.note)return label(issue.english||issue.message,issue.message);
  const { messages } = chosenReviewChange(issue, replacement);
  return label(messages.join(' '), messages.map(part => translate(wording(part), 'zh-CN')).join(' '));
}

function markStatus(text = '') {
  setCopy($('inline-status'), text);
  $('inline-status').hidden = !text;
}

function markMode(mode){
  const state=$('word-mark-state');
  state.hidden=!documentHost?.isWord;
  if(state.hidden)return;
  const fallback=mode==='preview';
  const off=mode==='off';
  setCopy(state,off?label('Word underlines are off.','Word 正文标记已关闭。'):
    fallback?label('Using the pane preview. Native marks require a supported Microsoft 365 Word subscription. Locate still selects text in Word.',
      '当前使用侧栏标红。正文下划线需要支持此功能的 Microsoft 365 订阅版 Word。点“定位”仍可选中原文。'):
    mode==='active'?label('Red for language edits, berry for author checks. Click a mark to review it.',
      '红色为语言修改，紫红色为待核实问题。点击正文标记查看意见。'):
      label('Word supports annotations. Waiting for a mark to be confirmed.','已检测到 Word 标记接口，等待正文标记结果。'));
  $('marked-preview').hidden=!fallback;
  if(fallback&&!$('marked-preview').open)$('marked-preview').open=true;
}

function queueMarks() {
  if (!documentHost?.annotations) return;
  clearTimeout(markTimer);
  const revision = ++markRevision;
  const enabled = $('inline-annotations').checked;
  const snapshot = enabled ? review?.snapshot : null;
  const main = snapshot?.stories?.[0];
  const markable = main ? visibleSuggestions.filter(issue => issue.start + issue.original.length <= main.text.length) : visibleSuggestions;
  const ranges=modePicker.value==='academic'?markable.flatMap(i=>spansFor(i).map(mark=>({...i,mark}))):markable;
  const index = ranges.findIndex(issue => currentIssueKey(issue) === currentSuggestion);
  const first = Math.max(0, Math.floor(index / 100)) * 100;
  const issues = snapshot ? ranges.slice(first, first + 100) : [];
  if(!enabled)markMode('off');
  markTimer = setTimeout(async () => {
    try {
      const tracked = $('tracked-edits').checked;
      const count = await documentHost.annotations.update(snapshot, issues, () => revision === markRevision, !tracked);
      if(revision!==markRevision)return;
      if(enabled&&issues.length){
        markMode(count?'active':'preview');
        if(!count)renderMarkedPreview();
      }
      if (revision === markRevision) markStatus(count ? (review?.snapshot.scope === 'document' ?
        label(`${count} marked in Word. Use Locate or Apply change in the pane.`, `已在 Word 中标记 ${count} 处。可在侧栏选择“定位”或“一键修改”。`) :
        tracked ? label('Apply a suggestion from the pane to keep a revision.', '请在侧栏应用建议，以保留 Word 修订。') :
          label('Click an underline in Word to see the reason and confirm the change in the pane.', '点击 Word 中的下划线，可在侧栏查看修改原因并确认。')) : '');
    } catch (error) {
      if (revision === markRevision) {
        console.warn('Word inline annotations unavailable:', error?.code ?? error?.name ?? 'Error');
        markStatus(label('Word could not display inline marks. Use Locate to select a passage.', 'Word 无法显示行内标记。可用“定位”选中文字。'));
        markMode(enabled?'preview':'off');
        renderMarkedPreview();
      }
    }
  }, 150);
}

function renderMarkedPreview() {
  const panel = $('marked-preview');
  const host = $('marked-excerpt');
  const cardHost = $('marked-suggestion');
  cardHost.hidden = true;
  if (panel.hidden || !panel.open) return;
  host.replaceChildren();
  if (!review) return;
  const snapshot = review.snapshot;
  let cursor = 0;
  const ranges=modePicker.value==='academic'?markSegments(visibleSuggestions):
    visibleSuggestions.map(item=>({item,start:item.start,end:item.start+item.original.length}));
  for (const {item:issue,start,end} of ranges) {
    if (start < cursor || !issue.original || snapshot.text.slice(issue.start, issue.start + issue.original.length) !== issue.original) continue;
    host.append(document.createTextNode(snapshot.text.slice(cursor, start)));
    const show = () => {
      const card = resultCard(wording(issue.category));
      card.append(reviewEditor(snapshot, issue).editor);
      cardHost.replaceChildren(card);
      cardHost.hidden = false;
    };
    const mark = button(snapshot.text.slice(start,end), `inline-mark ${issue.category.toLowerCase().replaceAll(' ', '-')}`, () => {
      show();
      if(canLocate(snapshot,issue))void locateIssue(snapshot,issue).catch(error=>message(error.message,true));
    });
    setCopy(mark, issueExplanation(issue, reviewReplacements(issue)[0]), 'title');
    mark.addEventListener('pointerenter', show);
    mark.addEventListener('focus', show);
    host.append(mark);
    cursor = end;
  }
  host.append(document.createTextNode(snapshot.text.slice(cursor)));
}
$('marked-preview').addEventListener('toggle', renderMarkedPreview);

function focusSuggestion(issue, scroll = false) {
  currentSuggestion = issue && currentIssueKey(issue);
  const index = visibleSuggestions.findIndex(item => currentIssueKey(item) === currentSuggestion);
  const count = visibleSuggestions.length;
  setCopy($('suggestion-position'), index < 0 ? label(`${count} available`, `共 ${count} 条`) :
    label(`${index + 1} of ${count}`, `第 ${index + 1} 条，共 ${count} 条`));
  for (const card of $('review-results').querySelectorAll('.suggestion')) {
    const active = index >= 0 && card.dataset.issue === currentSuggestion;
    card.classList.toggle('active-suggestion', active);
    if (active && scroll) card.scrollIntoView({ block: 'nearest' });
  }
}

function canLocate(snapshot, issue) {
  return snapshot.scope === 'document' && !/[\r\n\v\f\u0007]/.test(issue.original);
}

async function locateIssue(snapshot, issue) {
  const span=modePicker.value==='academic'?spansFor(issue)[0]:null;
  const target=span && snapshot.text.slice(issue.start,issue.start+issue.original.length)===issue.original
    ? {start:span.start,original:snapshot.text.slice(span.start,span.end)}:issue;
  selectionTools?.skipReviewSelection(target);
  await documentHost.locate(snapshot, target);
  focusSuggestion(issue, true);
  queueMarks();
}

function moveSuggestion(step) {
  if (!review || !visibleSuggestions.length) return;
  const snapshot = review.snapshot;
  const index = visibleSuggestions.findIndex(issue => currentIssueKey(issue) === currentSuggestion);
  const next = index < 0 ? step > 0 ? 0 : visibleSuggestions.length - 1 : (index + step + visibleSuggestions.length) % visibleSuggestions.length;
  const issue = visibleSuggestions[next];
  if (canLocate(snapshot, issue)) return locateIssue(snapshot, issue);
  focusSuggestion(issue, true);
}

for (const [id, step] of [['previous-suggestion', -1], ['next-suggestion', 1]]) {
  $(id).addEventListener('click', event => run(event.currentTarget, () => moveSuggestion(step), '…'));
}
$('inline-annotations').addEventListener('change', () => {
  try { localStorage.setItem(inlineKey, String($('inline-annotations').checked)); } catch { /* Keep the current setting. */ }
  queueMarks();
});
$('tracked-edits').addEventListener('change', event => {
  try { localStorage.setItem(trackedEditsKey, String(event.target.checked)); } catch { /* Keep this session's choice. */ }
  queueMarks();
});

function showDiff(node, original, replacement) {
  node.replaceChildren(...wordDiff(original, replacement).map(part => part.kind === 'equal' ? document.createTextNode(part.text) :
    el(part.kind === 'delete' ? 'del' : 'ins', '', part.text)));
}

function reviewEditor(snapshot, issue, onChange, confirm = applyReviewEdit) {
  const replacements = reviewReplacements(issue);
  const editor = el('div', 'stack');
  if(issue.note){
    const actions=el('div','button-row');
    const title=label('Verify with the author', '作者核实 · '+issue.title);
    editor.append(el('strong','caption',title),el('p','change author-excerpt',issue.original),
      el('p','hint review-reason',issueExplanation(issue)),actions);
    if(canLocate(snapshot,issue))actions.append(button(label('Locate','定位'),'secondary',event=>run(event.currentTarget,
      ()=>locateIssue(snapshot,issue),label('Locating…','正在定位…'))));
    onChange?.(issue);
    return {editor,actions};
  }
  const after = el('p', 'change review-replacement');
  const reason = el('p', 'hint review-reason');
  const diff = canLocate(snapshot, issue) ? button('', 'change locatable-change', () => {
    void locateIssue(snapshot, issue).catch(error => message(error.message, true));
  }) : el('p', 'change');
  const comparison = el('details', 'review-comparison');
  comparison.open=!!documentHost?.isWord&&snapshot.scope==='document';
  const removeText = label('Delete the highlighted text', '删除标记的文字');
  comparison.append(el('summary', '', label('Show changes', '查看增删对比')), diff);
  editor.append(el('strong', 'caption', label('Proposed text', '建议改为')), after,
    el('strong', 'caption', label('Reason', '修改原因')), reason, comparison);
  let replacement = replacements[0];
  function update() {
    setCopy(after, replacement === '' ? removeText : replacement);
    setCopy(reason, issueExplanation(issue, replacement));
    showDiff(diff, issue.original, replacement);
    onChange?.(chosenReviewChange(issue, replacement));
  }
  if (replacements.length > 1) {
    const variants = el('select', 'full review-variant');
    setCopy(variants, label('Choose a replacement', '选择改法'), 'aria-label');
    for (const text of replacements) {
      const option = el('option', '', text === '' ? removeText : text);
      option.value = text;
      variants.append(option);
    }
    variants.addEventListener('change', () => { replacement = variants.value; update(); });
    editor.prepend(variants);
  }
  update();
  const actions = el('div', 'button-row');
  actions.append(button(label('Apply change', '一键修改'), 'primary', event => run(event.currentTarget,
    () => confirm(snapshot, issue, replacement), label('Applying…', '正在应用…'))));
  if (canLocate(snapshot, issue)) actions.append(button(label('Locate', '定位'), 'secondary', event => run(event.currentTarget,
    () => locateIssue(snapshot, issue), label('Locating…', '正在定位…'))));
  editor.append(actions);
  return { editor, actions };
}

function wordChoices(){
  if(!documentHost?.replaceReview||review?.snapshot.scope!=='document'||modePicker.value!=='academic')return [];
  const checks=[...(review.authorNotes??[]),...(review.modelNotes??[])];
  const changes=visibleSuggestions.filter(i=>!i.note&&i.replacement?.trim()&&i.rule==='sentence'&&
    !checks.some(n=>n.start<i.start+i.original.length&&n.start+n.original.length>i.start));
  return changes.map(i=>({...i,replacement:i.chosen??i.replacement}));
}

function wordControls(){
  const count=wordChoices().length;
  const canRestore=lastWordEdit&&lastWordEdit.after===review?.snapshot.text&&review?.snapshot.scope==='document';
  $('word-actions').hidden=!count&&!canRestore;
  $('word-apply').hidden=!count;
  $('word-undo').hidden=!canRestore;
  setCopy($('word-apply'),label('Apply language edits · '+count,'采纳语言修改 · '+count));
}

async function writeWordText(snapshot,changes,restore=false){
  const plan=reviewPlan(snapshot.text,changes);
  const first=plan.sorted[0];
  const part=wordEditParts(first.original,first.replacement)[0];
  if(part?.replacement)selectionTools?.skipReviewSelection({original:part.replacement});
  await documentHost.replaceReview(snapshot,plan.sorted,{track:$('tracked-edits').checked});
  lastWordEdit=restore?undefined:plan;
}

async function applyWordGroup(restore){
  const snapshot=review?.snapshot;
  if(!snapshot||pendingEdits||!documentHost?.replaceReview)return;
  const edits=restore?(lastWordEdit?.after===snapshot.text?lastWordEdit.inverse:[]):wordChoices();
  if(!edits.length)return;
  const questions=review.modelNotes??[];
  stopModel();pendingEdits++;
  try{
    await writeWordText(snapshot,edits,restore);
    await record('Proofreading edit',edits.map(i=>i.replacement).join(' '));
    const fresh=await readReviewDocument();
    lastLiveText=fresh.text;
    if(fresh.text!==reviewPlan(snapshot.text,edits).after)lastWordEdit=undefined;
    const mode=modePicker.value,revision=reviewRevision;
    const result=await documentRuleReview(fresh.text,mode,sectionPicker.value,true);
    if(revision===reviewRevision&&scopePicker.value==='document'){
      review={snapshot:fresh,units:reviewSentences(fresh.text),...result,modelNotes:rebaseQuestions(questions,edits,fresh.text)};
      renderReview();updateTenseCheck(fresh,review.units);
    }
    message(restore?label('Text restored.','已还原上次修改的文本。'):
      label(`Applied ${edits.length} language edits. Check the result in Word.`,`已应用 ${edits.length} 条语言修改，请在 Word 中核对。未采纳审稿提问。`));
  }catch(e){lastLiveText=undefined;throw e;}
  finally{pendingEdits--;}
}
for(const [id,restore] of [['word-apply',false],['word-undo',true]]){
  const control=$(id);
  control.onclick=async()=>{
    await run(control,()=>applyWordGroup(restore),label('Updating Word…','正在更新 Word…'));
    wordControls();
    if(review?.snapshot&&lastLiveText===review.snapshot.text)queueAutomaticModel(review.snapshot,reviewRevision);
  };
}

async function applyReviewEdit(snapshot, issue, replacement, appliedInWord = false) {
  if(issue.note||pendingEdits)return;
  const activeReview = review;
  const revision = reviewRevision;
  let rebased;
  pendingEdits++;
  try {
    if (appliedInWord) {
      const position = snapshot.scope === 'document' ? 0 : snapshot.offset;
      const expected = snapshot.text.slice(0, issue.start) + replacement + snapshot.text.slice(issue.start + issue.original.length);
      const fresh = snapshot.stories ? await readReviewDocument() : await documentHost.read('document');
      if (!Number.isInteger(position) || (snapshot.scope === 'document' ? fresh.text !== expected :
        fresh.text.slice(position, position + expected.length) !== expected)) {
        lastLiveText = undefined;
        previewChanged = true;
        return;
      }
    } else if(documentHost.replaceReview&&snapshot.scope==='document'&&replacement.trim()&&issue.rule==='sentence'){
      await writeWordText(snapshot,[{...issue,replacement}]);
    } else await documentHost.replace(snapshot, issue, replacement, { track: $('tracked-edits').checked, selectChange:snapshot.scope==='document' });
    const { source } = chosenReviewChange(issue, replacement);
    const action = source === 'Academic corpus' ? 'Academic edit' :
      ['AI', 'Ollama', 'OpenAI'].includes(source) ? 'AI edit' : 'Proofreading edit';
    const saved = await record(action, replacement);
    if (activeReview?.snapshot === snapshot && reviewRevision === revision && review === activeReview && snapshot.scope === 'document') {
      const fresh = await readReviewDocument();
      const expected = snapshot.text.slice(0, issue.start) + replacement + snapshot.text.slice(issue.start + issue.original.length);
      if (fresh.text === expected && reviewRevision === revision && review === activeReview) {
        review = { ...activeReview, snapshot: fresh, units: reviewSentences(fresh.text), stats: undefined,authorNotes:undefined,prose:undefined,verbs:undefined,
          modelNotes:rebaseQuestions(activeReview.modelNotes??[],[{...issue,replacement}],fresh.text),
          issues: remainingSuggestions(activeReview.issues, issue, replacement, fresh.text),
          modelIssues: remainingSuggestions(activeReview.modelIssues ?? [], issue, replacement, fresh.text) };
        rebased = fresh;
        lastLiveText = fresh.text;
        renderReview();
        updateTenseCheck(fresh, review.units);
      } else if (reviewRevision === revision && review === activeReview) {
        review = undefined;
        lastLiveText = undefined;
        previewChanged = true;
        $('review-results').replaceChildren(el('p', 'empty', label('Check the document again to refresh the remaining suggestions.', '再次校对文档以刷新其余建议。')));
      }
    } else if (reviewRevision === revision && review === activeReview) await checkWriting(snapshot.scope, false, true);
    message(activityMessage('Suggestion applied.', '已应用建议。', saved));
  } finally {
    pendingEdits--;
    if (rebased && !activeReview.modelReviewed) queueAutomaticModel(rebased, revision);
  }
}

function renderReview() {
  const result = $('review-results');
  const filter = $('review-filter');
  const text = review?.snapshot.text ?? '';
  const paper=review?.snapshot.scope==='document'&&modePicker.value==='academic';
  const rules=paper?(review.issues??[]).filter(i=>!i.rule?.startsWith('academic-unit-')):(review?.issues??[]);
  const verbs=paper?(review.verbs??=academicVerbs(text,profile.dialect)):[];
  const raw = filterSuggestions(text, [...rules,...verbs,...(review?.modelIssues??[])], profile)
    .filter(issue => Number.isInteger(issue.start) && issue.start >= 0 && text.slice(issue.start, issue.start + issue.original.length) === issue.original);
  const usable=paper?inProse(raw,review.prose??=editableProse(text,review.snapshot.stories)):raw;
  let grouped = review?.snapshot.scope === 'document' ? groupSentenceSuggestions(text, usable, review.units) : raw;
  if(paper){
    grouped=grouped.flatMap(issue=>{
      const changes=issue.changes.filter(c=>preservesReviewTerms(issue.original,c.replacement));
      if(!changes.length)return [];
      return [{...issue,...changes[0],changes,alternatives:changes.map(c=>c.replacement)}];
    });
    review.authorNotes??=refereeNotes(text,review.snapshot.stories);
    const seen=new Set();
    for(const note of [...review.authorNotes,...(review.modelNotes??[])]){
      const id=note.start+'|'+note.original;
      if(!note.note||seen.has(id)||text.slice(note.start,note.start+note.original.length)!==note.original)continue;
      grouped.push(note);seen.add(id);
    }
    grouped.sort((a,b)=>a.start-b.start);
  }
  const issues = grouped.filter(issue => !ignored.has(currentIssueKey(issue)));
  const current = filter.value;
  const categories = [...new Set(issues.flatMap(issue => issue.categories ?? [issue.category]))].sort();
  filter.replaceChildren(...['All categories', ...categories].map((category, index) => {
    const option = el('option', '', category==='Author check'?label('Author checks','待核实'):wording(category));
    option.value = index === 0 ? 'all' : category;
    return option;
  }));
  filter.value = categories.includes(current) ? current : 'all';
  visibleSuggestions = issues.filter(item => filter.value === 'all' || (item.categories ?? [item.category]).includes(filter.value));
  wordControls();
  $('suggestion-navigation').hidden = !visibleSuggestions.length;
  queueMarks();
  renderMarkedPreview();
  if (!review) return;
  const { words: count, sentences, minutes } = review.stats ??= writingStats(review.snapshot.text);
  $('words').textContent = count.toLocaleString('en');
  $('sentences').textContent = (review.units?.length ?? sentences).toLocaleString('en');
  setCopy($('minutes'), label(`${minutes} min`, `${minutes} 分钟`));
  const countLabel = issues.length;
  setCopy($('review-title'), review.units ?
    label(`${countLabel} to review`, `${countLabel} 条审阅意见`) :
    label(`${countLabel} ${countLabel === 1 ? 'suggestion' : 'suggestions'}`, `${countLabel} 条建议`));
  const insight = $('review-insight');
  const sections = review.sections?.length ? review.sections : [review.section].filter(Boolean);
  const notices = [review.notice, review.snapshot.notice].filter(Boolean);
  insight.hidden = !review.tone && !review.summary && !notices.length && !sections.length;
  const formatInsight = (locale, sectionTitle, toneTitle, separator) => [
    sections.length ? `${sectionTitle} · ${sections.map(name => translate(wording(name), locale)).join(separator)}` : '',
    review.tone ? `${toneTitle} · ${translate(wording(review.tone), locale)}` : '', review.summary,
    ...notices.map(notice => translate(wording(notice), locale))
  ].filter(Boolean).join(' · ');
  setCopy(insight, label(formatInsight('en', 'Section', 'Tone', ', '), formatInsight('zh-CN', '论文部分', '语气', '、')));
  result.replaceChildren();
  if (!issues.length) return result.append(el('p', 'empty', review.snapshot.text.trim() ? label('No suggestions for this text.', '这段文字暂无修改建议。') : label('Add text to check your writing.', '添加文字后即可开始校对。')));
  const { snapshot } = review;
  for (const issue of visibleSuggestions) {
    const card = el('article', 'suggestion');
    card.dataset.issue = currentIssueKey(issue);
    const heading = el('div', 'suggestion-heading');
    const categoryLabel = el('span', 'tag');
    const sourceLabel = el('span', 'caption');
    heading.append(categoryLabel, sourceLabel);
    if (issue.sentenceNumber) {
      const location = snapshot.stories?.findLast(story => story.start <= issue.start)?.label;
      const locationSuffix = locale => location && location !== 'Body' ? ` · ${translate(wording(location), locale)}` : '';
      card.append(el('h3', 'sentence-label', label(`Sentence ${issue.sentenceNumber}${locationSuffix('en')}`,
        `第 ${issue.sentenceNumber} 句${locationSuffix('zh-CN')}`)));
    }
    const { editor, actions } = reviewEditor(snapshot, issue, ({ category, source, replacement }) => {
      if(!issue.note)issue.chosen=replacement;
      categoryLabel.className = `tag ${category.toLowerCase().replaceAll(' ', '-')}`;
      setCopy(categoryLabel, issue.note?label('Author check','待核实'):wording(category));
      setCopy(sourceLabel, wording(source));
    });
    card.append(heading, editor);
    const spelling = issue.spelling ?? (issue.category === 'Spelling' && !/\s/.test(issue.original) ? issue.original : null);
    if (spelling && spelling.length <= 80) {
      actions.append(button(label('Add to dictionary', '添加到词典'), 'text-button', event => run(event.currentTarget, async () => {
        if (profile.dictionary.length >= 300) throw new Error('Remove a term from your personal dictionary before adding another.');
        saveProfile({ ...profile, dictionary: [...new Set([...profile.dictionary, spelling])] });
        await checkWriting(snapshot.scope, false, true);
        message(label('Added to your personal dictionary.', '已添加到个人词典。'));
      })));
    }
    actions.append(button(label('Dismiss', '忽略'), 'text-button', () => { ignored.add(currentIssueKey(issue)); renderReview(); }));
    result.append(card);
  }
  focusSuggestion(visibleSuggestions.find(issue => currentIssueKey(issue) === currentSuggestion));
}

function requestReview(text, mode, section, enhanced, basicOnly, fullDocument = false) {
  if (!text.trim()) return { issues: [] };
  const data = { text, preferences: profile, fullDocument };
  if (mode === 'general') return api(enhanced ? 'ai-review' : 'review', { ...data, basicOnly }, enhanced ? 190000 : 100000);
  return api('academic-review', { ...data, enhanced, mode, section }, enhanced ? 190000 : 100000);
}

async function documentRuleReview(text, mode, section, basicOnly) {
  if (text.length <= 45000) return requestReview(text, mode, section, false, basicOnly, true);
  const issues = [];
  const sections = new Set();
  let notice;
  for (const batch of reviewBatches(text, 45000)) {
    const part = await requestReview(batch.text, mode, section, false, basicOnly, true);
    issues.push(...part.issues.map(issue => ({ ...issue, start: issue.start + batch.offset })));
    for (const section of part.sections ?? []) sections.add(section);
    notice ??= part.notice;
  }
  return { issues, sections: [...sections], notice };
}

function modelStatus(text = '', progress) {
  const status = $('auto-model-status');
  setCopy(status, wording(text));
  status.hidden = !text;
  const meter = $('model-review-progress');
  meter.hidden = !progress;
  if (progress) { meter.max = progress.total; meter.value = progress.reviewed; }
}

function currentModelJob(job) {
  return scopePicker.value === 'document' && !pendingEdits && review?.snapshot === job.snapshot && reviewRevision === job.revision &&
    (job.explicit || !interactivePassageBusy && capabilities.academicProvider === 'Ollama' && $('live-review').checked && $('auto-model').checked);
}

function prioritizePassage(busy) {
  interactivePassageBusy = busy;
  if (busy) {
    if (automaticModelRequest || pendingModel && !pendingModel.explicit) stopModel();
  }
  else if (review?.snapshot && !review.modelReviewed && !pendingModel?.explicit) queueAutomaticModel(review.snapshot, reviewRevision);
}

function stopModel() {
  clearTimeout(modelTimer);
  pendingModel = undefined;
  activeModelRequest?.abort();
  $('cancel-model').hidden = true;
  modelStatus();
}
$('cancel-model').addEventListener('click', () => {
  stopModel();
  modelStatus(label('Stopped. Completed suggestions are still available.', '已停止，已完成的建议仍可查看。'));
});

function queueAutomaticModel(snapshot, revision, explicit = false, priority) {
  if (!explicit && activeModelRequest && !activeModelRequest.signal.aborted && !automaticModelRequest) return;
  clearTimeout(modelTimer);
  pendingModel = undefined;
  const job = { snapshot, revision, explicit, priority, mode: modePicker.value, section: sectionPicker.value, preferences: profile };
  if (!snapshot.text.trim() || !currentModelJob(job)) return;
  pendingModel = job;
  $('cancel-model').hidden = false;
  modelStatus(label('Preparing sentence-by-sentence review…', '正在准备逐句校对…'));
  if (!modelInFlight) modelTimer = setTimeout(runAutomaticModel, explicit ? 0 : 700);
}

async function runAutomaticModel() {
  const job = pendingModel;
  pendingModel = undefined;
  if (!job || !currentModelJob(job)) { $('cancel-model').hidden = true; return; }
  const { snapshot, mode, section, preferences } = job;
  modelInFlight = true;
  const cancel = activeModelRequest = new AbortController();
  automaticModelRequest = job.explicit ? undefined : cancel;
  const allowCloudContext = capabilities.academicProvider === 'OpenAI' && preferences.cloudContext === true;
  const batches = manuscriptBatches(snapshot.text, {
    priority: job.priority, stories: snapshot.stories, context: capabilities.academicProvider === 'Ollama' || allowCloudContext
  });
  const total = batches.reduce((count, batch) => count + batch.count, 0);
  let reviewed = 0, stale = false;
  const stillCurrent = async () => {
    if (cancel.signal.aborted || !currentModelJob(job)) return false;
    stale = (await readReviewDocument()).text !== snapshot.text;
    return !stale && !cancel.signal.aborted && currentModelJob(job);
  };
  const modelIssues = new Map((review.modelIssues ?? []).map(issue => [issue.start, issue]));
  const modelNotes = new Map((review.modelNotes??[]).map(issue=>[issue.start,issue]));
  try {
    if (!total) { modelStatus(label('No body text to review.', '没有可润色的正文。')); return; }
    if (!await stillCurrent()) return;
    const showProgress = () => modelStatus(label(`Reviewing sentences · ${reviewed} of ${total}`, `正在逐句校对 · ${reviewed} / ${total}`), { reviewed, total });
    showProgress();
    const settingsKey = JSON.stringify([mode, section, preferences, capabilities.academicProvider]);
    for (const batch of batches) {
      if (cancel.signal.aborted || !currentModelJob(job)) return;
      const key = JSON.stringify([settingsKey, batch.text, batch.context]);
      let result = modelBatches.get(key);
      if (!result) {
        result = await api('sentence-review', { text: batch.text, mode, section, preferences,reviewer:mode==='academic',
          context: batch.context, allowCloudContext, expectedProvider: capabilities.academicProvider ?? null }, 375000, cancel.signal);
        if (result.reviewed === result.total) {
          modelBatches.set(key, result);
          if (modelBatches.size > 250) modelBatches.delete(modelBatches.keys().next().value);
        }
      }
      if (!await stillCurrent()) return;
      reviewed += result.reviewed;
      let changed = false;
      if (result.reviewed === result.total) {
        for (const start of modelNotes.keys()) {
          if(start>=batch.offset&&start<batch.offset+batch.text.length){modelNotes.delete(start);changed=true;}
        }
        for (const start of modelIssues.keys()) {
          if (start >= batch.offset && start < batch.offset + batch.text.length) { modelIssues.delete(start); changed = true; }
        }
      }
      for (const issue of result.issues) {
        const start = batch.offset + issue.start;
        modelIssues.set(start, { ...issue, start });
        changed = true;
      }
      for(const note of result.notes??[]){
        if(!note.note||batch.text.slice(note.start,note.start+note.original.length)!==note.original)continue;
        const start=batch.offset+note.start;
        modelNotes.set(start,{...note,start});changed=true;
      }
      if (changed) { review.modelIssues = [...modelIssues.values()];review.modelNotes=[...modelNotes.values()]; renderReview(); }
      showProgress();
    }
    review.modelReviewed = reviewed === total;
    modelStatus(review.modelReviewed ? label(`Reviewed all ${total} ${total === 1 ? 'sentence' : 'sentences'}.`, `已校对全部 ${total} 句。`) :
      label(`Reviewed ${reviewed} of ${total}. Choose Polish document to retry the remaining text.`,
        `已校对 ${reviewed} / ${total} 句。点击“全文润色”可重试剩余文字。`), { reviewed, total });
  } catch (error) {
    if (!cancel?.signal.aborted && currentModelJob(job)) modelStatus(label(`Reviewed ${reviewed} of ${total}. ${error.message}`,
      `已校对 ${reviewed} / ${total} 句。${translate(wording(error.message), 'zh-CN')}`), total ? { reviewed, total } : undefined);
  } finally {
    modelInFlight = false;
    activeModelRequest = automaticModelRequest = undefined;
    $('cancel-model').hidden = !pendingModel;
    if (pendingModel) modelTimer = setTimeout(runAutomaticModel, pendingModel.explicit ? 0 : 700);
    else if (!cancel.signal.aborted && currentModelJob(job) && reviewed<total && stale)
      modelStatus(label('The document changed. Run the review again.', '正文已变动，请重新运行全文润色。'));
  }
}

async function checkWriting(scope, ai = false, allowEmpty = false) {
  const revision = reviewRevision;
  const [mode, section] = [modePicker.value, sectionPicker.value];
  const wholeDocument = scope === 'document';
  const snapshot = wholeDocument ? await readReviewDocument() : allowEmpty ? await documentHost.read(scope) : await readText(scope, ai ? 16000 : 60000);
  const result = wholeDocument ? await documentRuleReview(snapshot.text, mode, section, false) :
    await requestReview(snapshot.text, mode, section, ai, false);
  if (reviewRevision !== revision) return;
  review = { snapshot, units: wholeDocument ? reviewSentences(snapshot.text) : undefined, modelReviewed: !wholeDocument && ai, ...result };
  if (wholeDocument) { lastLiveText = snapshot.text; updateTenseCheck(snapshot, review.units); }
  renderReview();
  if (wholeDocument) queueAutomaticModel(snapshot, revision, ai);
}

async function manualReview(control, ai) {
  if (!documentHost || reviewBusy || pendingEdits) return;
  await run(control, async () => {
    stopModel();
    reviewBusy = true;
    try { await checkWriting(scopePicker.value, ai); }
    finally { reviewBusy = false; }
  }, ai ? label('Reviewing…', '正在校对…') : label('Checking…', '正在检查…'));
  updateReviewControls();
}
$('run-review').addEventListener('click', event => manualReview(event.currentTarget, false));
$('run-ai-review').addEventListener('click', event => manualReview(event.currentTarget, true));
$('review-filter').addEventListener('change', renderReview);
function reviewOptionsChanged() {
  stopModel();
  reviewRevision++;
  lastLiveText = undefined;
  previewChanged = true;
  review = undefined;
  ignored.clear();
  setCopy($('review-title'), label('Suggestions', '建议'));
  $('review-insight').hidden = true;
  modelStatus();
  $('review-results').replaceChildren(el('p', 'empty', scopePicker.value === 'selection' ?
    label('Select a passage and check writing.', '请选择一段文字，再点击“开始校对”。') : label('Checking the selected editing mode.', '正在按所选模式校对。')));
  renderReview();
  updateReviewControls();
  void liveReview();
}
scopePicker.addEventListener('change', reviewOptionsChanged);
sectionPicker.addEventListener('change', reviewOptionsChanged);
modePicker.addEventListener('change', () => {
  try { localStorage.setItem(editingModeKey, modePicker.value); } catch { /* Keep this session's choice. */ }
  reviewOptionsChanged();
});
$('live-review').addEventListener('change', () => {
  lastLiveText = undefined;
  previewChanged = true;
  if (!$('live-review').checked && (automaticModelRequest || pendingModel && !pendingModel.explicit)) stopModel();
  void liveReview();
});
$('auto-model').addEventListener('change', () => {
  try { if(!capabilities.remote) localStorage.setItem(automaticReviewKey, String($('auto-model').checked)); } catch { /* Keep the session preference. */ }
  if (!$('auto-model').checked) {
    if (automaticModelRequest || pendingModel && !pendingModel.explicit) stopModel();
  } else if (review?.snapshot) queueAutomaticModel(review.snapshot, reviewRevision);
});
$('preview-text').addEventListener('input', () => { previewChanged = true; });

async function liveReview() {
  if (!documentHost || reviewBusy || pendingEdits || activePanel !== 'review' || document.hidden || !$('live-review').checked ||
      scopePicker.value !== 'document' || (!documentHost.isWord && !previewChanged)) return;
  reviewBusy = true;
  const revision = reviewRevision;
  const [mode, section] = [modePicker.value, sectionPicker.value];
  try {
    const snapshot = await readReviewDocument();
    if (reviewRevision !== revision) return;
    previewChanged = false;
    if (snapshot.text === lastLiveText) return;
    const priority = firstChange(lastLiveText, snapshot.text);
    stopModel();
    lastLiveText = snapshot.text;
    const result = await documentRuleReview(snapshot.text, mode, section, true);
    if (reviewRevision === revision && scopePicker.value === 'document' && $('live-review').checked) {
      review = { snapshot, units: reviewSentences(snapshot.text), ...result };
      renderReview();
      updateTenseCheck(snapshot, review.units);
      queueAutomaticModel(snapshot, revision, false, priority);
    }
  } catch (error) {
    lastLiveText = undefined;
    previewChanged = true;
    if (reviewRevision === revision) modelStatus(error.message);
  }
  finally { reviewBusy = false; }
}

const corpusForm = $('corpus-search');
let corpusQuery;
let corpusOffset = 0;

async function searchCorpus(offset) {
  const { entries, total } = await api('academic-corpus', { ...corpusQuery, offset });
  corpusOffset = offset;
  $('corpus-pages').hidden = total <= 12;
  const range = `${offset + 1}–${Math.min(offset + entries.length, total)}`;
  setCopy($('corpus-page'), label(`${range} of ${total}`, `第 ${range} 条，共 ${total} 条`));
  $('corpus-previous').disabled = offset <= 0;
  $('corpus-next').disabled = offset + 12 >= total;
  const result = $('corpus-results');
  result.replaceChildren();
  if (!entries.length) result.append(el('p', 'empty', label('No entries matched these words.', '没有找到与这些词匹配的条目。')));
  for (const entry of entries) {
    const heading = entry.zh ? label(entry.heading, entry.heading + ' · ' + entry.zh) : entry.heading;
    const card = resultCard(heading, entry.note);
    if (entry.aliases?.length) card.append(el('p', 'hint', entry.aliases.join(' · ')));
    card.append(el('p', 'hint', entry.example));
    if (entry.kind !== 'paper') {
      if (!entry.sources.length) card.append(el('p', 'hint', label('Isogrammer example', 'Isogrammer 原创示例')));
      card.append(button(label('Copy example', '复制示例'), 'secondary', event => run(event.currentTarget,
        () => copyText(entry.example), label('Copying…', '正在复制…'))));
    }
    for (const source of entry.sources) {
      const link = safeLink(`https://doi.org/${source.doi}`, `${source.journal} · ${source.citation}`);
      if (link) {
        link.title = source.title;
        const provenance = el('div', 'hint');
        provenance.append(link);
        card.append(provenance);
      }
    }
    result.append(card);
  }
}
corpusForm.addEventListener('submit', event => {
  event.preventDefault();
  void run(corpusForm.querySelector('button'), async () => {
    corpusQuery = { query: $('corpus-query').value, section: sectionPicker.value, kind: $('corpus-kind').value, journal: $('corpus-journal').value };
    await searchCorpus(0);
  }, label('Searching…', '正在搜索…'));
});
for (const [id, step] of [['corpus-previous', -12], ['corpus-next', 12]]) {
  $(id).addEventListener('click', async () => {
    if ($(id).disabled) return;
    try { await searchCorpus(Math.max(0, corpusOffset + step)); }
    catch (error) { message(error.message, true); }
  });
}
$('corpus-journal').addEventListener('change', () => { if ($('corpus-journal').value) $('corpus-kind').value = 'paper'; });
$('corpus-kind').addEventListener('change', () => { if ($('corpus-kind').value !== 'paper') $('corpus-journal').value = ''; });

$('auto-open').addEventListener('change', async event => {
  const control = event.currentTarget;
  const open = control.checked;
  control.disabled = true;
  try {
    await documentHost.saveData(autoOpenKey, open);
    message(label('Save this Word document to keep the setting.', '请保存这份 Word 文档以保留设置。'));
  } catch (error) {
    control.checked = !open;
    message(error.message, true);
  } finally { control.disabled = false; }
});

function showOutput(id, title, text, actions) {
  const result = $(id);
  const card = resultCard(title, text);
  const row = el('div', 'button-row');
  for (const { label: actionLabel, action } of actions) row.append(button(actionLabel, 'primary', event => run(event.currentTarget, action, label('Applying…', '正在应用…'))));
  row.append(button(label('Copy', '复制'), 'secondary', event => run(event.currentTarget, () => copyText(text), label('Copying…', '正在复制…'))));
  card.append(row);
  result.replaceChildren(card);
  result.hidden = false;
  return { result, card };
}

const contextTools = new Set(['continue', 'summarize', 'translate', 'critique', 'rubric', 'reader', 'evidence']);
let chatTurns = [];
let conversationRevision = 0;
$('reset-chat').addEventListener('click', () => {
  conversationRevision++;
  chatTurns = [];
  $('reset-chat').hidden = true;
  $('compose-result').hidden = true;
});
$('compose-action').addEventListener('change', event => {
  const prompt = $('compose-prompt');
  const translating = event.target.value === 'translate';
  prompt.hidden = $('compose-prompt-label').hidden = translating;
  $('compose-translation-note').hidden = !translating;
  $('compose-scope').querySelector('[value="none"]').disabled = translating;
  if (!capabilities.ai) $('run-compose').disabled = !translating;
  $('compose-result').hidden = true;
  if (contextTools.has(event.target.value) && $('compose-scope').value === 'none') $('compose-scope').value = 'selection';
  setCopy(prompt, { rubric: label('Paste your assessment criteria.', '粘贴评分标准。'),
    reader: label('Describe your reader and what they need to understand.', '说明读者是谁，以及他们需要了解什么。'), chat: label('Ask a question about the argument, language, or structure.', '可就论证、语言或结构提问。') }[event.target.value] ??
    label('Describe what you want to write, who will read it, and what to include.', '说明要写什么、写给谁，以及需要包含哪些内容。'), 'placeholder');
  $('reset-chat').hidden = event.target.value !== 'chat' || !chatTurns.length;
});
$('run-compose').addEventListener('click', event => run(event.currentTarget, async () => {
  $('compose-result').hidden = true;
  const action = $('compose-action').value;
  const scope = $('compose-scope').value;
  const snapshot = scope === 'none' ? { text: '' } : await readText(scope, 16000);
  if (action !== $('compose-action').value) return;
  const prompt = $('compose-prompt').value;
  const revision = conversationRevision;
  const translating = action === 'translate';
  const mode = translating && translationDirection(snapshot.text);
  if (translating && !mode) throw uiError('Choose Chinese or English text.', '请选择中文或英文文字。');
  const local = translating && selectionTools.availableTranslation(snapshot.text.trim(), mode);
  const { text, usage } = local ? { text: local } : await api('generate', translating ?
    { action, text: snapshot.text, preferences: { dialect: profile.dialect }, expectedProvider: capabilities.academicProvider ?? null } :
    { action, text: snapshot.text, prompt, preferences: profile, ...(action === 'chat' ? { conversation: chatTurns } : {}) },
    translating ? 390000 : 190000);
  setUsage(usage);
  if (action !== $('compose-action').value) return;
  if (action === 'chat') {
    if (revision !== conversationRevision || $('compose-action').value !== 'chat') return;
    const { card } = showOutput('compose-result', label('Writing assistant', '写作助手'), text, []);
    if (chatTurns.length) {
      const earlier = el('details', 'section-card');
      earlier.append(el('summary', '', label('Earlier messages', '较早的对话')));
      for (const turn of chatTurns) earlier.append(el('p', 'hint', turn.role === 'user' ? label('You', '你') : 'Isogrammer'), el('p', 'output', turn.content));
      card.append(earlier);
    }
    chatTurns = [...chatTurns, { role: 'user', content: prompt }, { role: 'assistant', content: text }].slice(-8);
    $('reset-chat').hidden = false;
    if ($('compose-prompt').value === prompt) $('compose-prompt').value = '';
    return;
  }
  const feedback = ['critique', 'rubric', 'reader', 'evidence'].includes(action);
  if (feedback) showOutput('compose-result', label('Writing feedback', '写作反馈'), text, []);
  else {
    let inserted = false;
    showOutput('compose-result', translating ? label('Translation', '译文') : label('Generated text', '生成的文字'), text, [{ label: label('Insert in document', '插入文档'), action: async () => {
      if (inserted) return;
      await documentHost.insert(text);
      inserted = true;
      const saved = await record(translating ? 'Translation' : 'AI generation', text);
      message(activityMessage('Text inserted.', '已插入文字。', saved));
    } }]);
  }
}, label('Generating…', '正在生成…')));

function initSnippets() {
  let snippets = [];
  try { snippets = JSON.parse(localStorage.getItem(snippetsKey)) ?? []; } catch { /* Start with an empty library. */ }
  const form = $('snippet-form');
  const picker = $('snippet-select');
  const name = $('snippet-name');
  const text = $('snippet-text');
  let editing = -1;

  function choose(index) {
    editing = index;
    picker.value = String(index);
    name.value = snippets[index]?.name ?? '';
    text.value = snippets[index]?.text ?? '';
    $('insert-snippet').disabled = $('delete-snippet').disabled = index < 0;
  }
  function render(index) {
    $('snippet-library').hidden = !snippets.length;
    picker.replaceChildren(...snippets.map((item, i) => {
      const option = el('option', '', item.name);
      option.value = i;
      return option;
    }));
    choose(index);
  }
  function save(next, index) {
    localStorage.setItem(snippetsKey, JSON.stringify(next));
    snippets = next;
    render(index);
  }

  picker.addEventListener('change', () => choose(Number(picker.value)));
  $('new-snippet').addEventListener('click', () => { choose(-1); name.focus(); });
  $('delete-snippet').addEventListener('click', () => run($('delete-snippet'), async () => {
    if (editing < 0) return;
    const next = snippets.filter((_, i) => i !== editing);
    save(next, Math.min(editing, next.length - 1));
    message(label('Snippet removed.', '已移除片段。'));
  }));
  $('insert-snippet').addEventListener('click', () => run($('insert-snippet'), async () => {
    const snippet = snippets[editing];
    if (!snippet) return;
    await documentHost.insert(snippet.text);
    const saved = await record('Snippet', snippet.text);
    message(activityMessage('Snippet inserted.', '已插入片段。', saved));
  }, label('Inserting…', '正在插入…')));
  form.addEventListener('submit', event => {
    event.preventDefault();
    void run(form.querySelector('[type="submit"]'), async () => {
      const item = { name: name.value.trim(), text: text.value };
      if (!item.name || !item.text.trim()) throw new Error('Enter a name and text for this snippet.');
      if (snippets.some((snippet, i) => i !== editing && snippet.name.toLowerCase() === item.name.toLowerCase())) throw new Error('A snippet already uses this name.');
      if (editing < 0 && snippets.length >= 40) throw new Error('Remove a snippet before saving another.');
      const index = editing < 0 ? snippets.length : editing;
      const next = [...snippets];
      next[index] = item;
      save(next, index);
      message(label('Snippet saved.', '已保存片段。'));
    });
  });
  render(snippets.length ? 0 : -1);
}

const originality = $('originality-result');
function showOriginality(card, version) {
  if (version === originalityVersion) originality.replaceChildren(card);
}

function addPassages(card, passages) {
  if (!passages.length) return;
  const box = el('details', 'section-card');
  box.append(el('summary', '', label('Show matched passages', '显示重合段落')));
  for (const passage of passages) box.append(el('p', 'output form-inner', passage));
  card.append(box);
}

$('scan-local').addEventListener('click', event => run(event.currentTarget, async () => {
  const version = ++originalityVersion;
  const { text } = await readText($('originality-scope').value, 60000);
  const pasted = $('source-text').value;
  const files = [...$('source-files').files];
  if (files.length > 5 || files.some(file => file.size > 240000)) throw new Error('Use at most five plain-text files, each no larger than 240 KB.');
  const sources = await Promise.all(files.map(async file => {
    const text = await file.text();
    if (text.includes('\0')) throw new Error('Choose UTF-8 plain-text files.');
    return { name: file.name, text };
  }));
  if (pasted.trim()) sources.push({ name: label('Pasted source', '粘贴的来源'), text: pasted });
  if (!sources.length) throw new Error('Paste or upload a source to compare.');
  if (words(text).length < 8 || !sources.some(source => words(source.text).length >= 8)) throw new Error('Use at least eight words in the passage and at least one source.');
  const result = compareSources(text, sources);
  const percent = Math.round(100 * result.matchedWords / result.totalWords);
  const card = resultCard(label(`${percent}% local overlap`, `本地文字重合率 ${percent}%`),
    label(`${result.matchedWords} of ${result.totalWords} words occurred in exact sequences of eight or more words. Review the context and attribution.`,
      `${result.totalWords} 个词中有 ${result.matchedWords} 个出现在连续至少八词完全相同的片段中。请核对上下文和引用。`));
  for (const item of result.results) {
    const group = resultCard(item.name, label(`${item.matchedWords} words overlap.`, `有 ${item.matchedWords} 个词重合。`));
    addPassages(group, item.passages);
    card.append(group);
  }
  showOriginality(card, version);
}, label('Comparing…', '正在比对…')));

$('detect-ai').addEventListener('click', event => run(event.currentTarget, async () => {
  const version = ++originalityVersion;
  const { text } = await readText($('originality-scope').value, 60000);
  const result = await api('ai-detection', { text });
  const score = Math.round(result.aiShare * 100);
  const card = resultCard(result.sandbox ? label('Sample AI detection result', 'AI 检测示例结果') :
    label(`${score}% flagged as AI-generated`, `${score}% 的文字被标记为 AI 生成`),
    label(`${result.sandbox ? `Sample score: ${score}%. ` : ''}Copyleaks estimates the share of words it classifies as AI-generated. False positives and false negatives are possible.`,
      `${result.sandbox ? `示例分数 ${score}%。` : ''}Copyleaks 会估算被归类为 AI 生成的词语比例。结果可能存在误判和漏判。`));
  if (result.model) card.append(el('p', 'hint', label(`Model ${result.model}`, `模型 ${result.model}`)));
  addPassages(card, result.passages);
  showOriginality(card, version);
}, label('Detecting…', '正在检测…')));

async function pollScan(id, version, attempts = 24) {
  for (let i = 0; i < attempts && version === originalityVersion; i++) {
    const { status, report, sandbox } = await api(`plagiarism/${id}`);
    if (status === 'error') return showOriginality(resultCard(label('Scan failed', '查重失败'), wording(report?.message)), version);
    if (status === 'completed') {
      const score = Math.round(report.score);
      const card = resultCard(sandbox ? label('Sample web scan result', '网页查重示例结果') : label(`${score}% web similarity`, `网页相似度 ${score}%`),
        label(`${sandbox ? `Sample score: ${score}%. ` : ''}Review these matches for proper quotation and attribution.`,
          `${sandbox ? `示例分数 ${score}%。` : ''}请核对这些重合片段的引用格式及来源。`));
      for (const item of report.results) {
        const source = el('div', 'section-card');
        source.append(safeLink(item.url, item.name) ?? el('strong', '', item.name));
        if (Number.isFinite(item.matchedWords)) source.append(el('p', 'hint', label(`${item.matchedWords} matched words`, `${item.matchedWords} 个词重合`)));
        if (item.introduction) source.append(el('p', 'output', item.introduction));
        card.append(source);
      }
      if (report.citations) {
        const { unmatched, unused, needsReview } = report.citations;
        card.append(resultCard(label('Citation cross-check', '引文交叉核对'),
          label(`${unmatched} citations without a reference. ${unused} unused references. ${needsReview} citations need review.`,
            `${unmatched} 条引文缺少参考文献，${unused} 条参考文献未被引用，${needsReview} 条引文需要复核。`)));
      }
      return showOriginality(card, version);
    }
    if (i + 1 < attempts) await new Promise(resolve => setTimeout(resolve, 3500));
  }
  const card = resultCard(label('Web scan pending', '正在等待查重结果'), label('Check again to see whether Copyleaks has returned a result.', '可重新查询 Copyleaks 是否已返回结果。'));
  card.append(button(label('Check status', '查询状态'), 'secondary', event => run(event.currentTarget, () => pollScan(id, version, 1), label('Checking…', '正在检查…'))));
  showOriginality(card, version);
}

$('scan-web').addEventListener('click', event => run(event.currentTarget, async () => {
  const version = ++originalityVersion;
  const { text } = await readText($('originality-scope').value, 60000);
  const { id } = await api('plagiarism', { text, crossCheck: $('citation-check').checked });
  currentScan = id;
  try { await documentHost.saveData(scanKey, id); } catch { /* The in-session scan ID is still available. */ }
  showOriginality(resultCard(label('Scanning the web', '正在进行网页查重'), label('Waiting for Copyleaks to return a result.', '正在等待 Copyleaks 返回结果。')), version);
  await pollScan(currentScan, version);
}, label('Scanning…', '正在查重…')));

try {
  [documentHost, capabilities] = await Promise.all([
    connectDocument($('preview-text')), api('status').catch(() => ({}))
  ]);
  setCopy($('host-status'), documentHost.isWord ? 'Word' : label('Preview', '预览'));
  $('host-status').classList.toggle('word', documentHost.isWord);
  $('preview').hidden = documentHost.isWord;
  document.body.classList.toggle('word-review',!!documentHost.isWord);
  $('marked-preview').hidden = Boolean(documentHost.annotations);
  if(documentHost.isWord)markMode(documentHost.annotations?'waiting':'preview');
  $('inline-label').hidden = !documentHost.annotations;
  $('tracked-edits-label').hidden = !documentHost.supportsTrackedEdits;
  if (documentHost.supportsTrackedEdits) {
    try { $('tracked-edits').checked = localStorage.getItem(trackedEditsKey) === 'true'; } catch { /* Use the default. */ }
  }
  if (documentHost.annotations) {
    try { $('inline-annotations').checked = localStorage.getItem(inlineKey) !== 'false'; } catch { /* Keep inline annotations enabled. */ }
    if(!$('inline-annotations').checked)markMode('off');
    documentHost.annotations.onAction({
      focus: (issue, clicked) => {
        if (clicked && activePanel !== 'review') switchPanel('review');
        if (activePanel === 'review') focusSuggestion(issue, true);
      },
      dismiss: issue => { ignored.add(currentIssueKey(issue)); renderReview(); },
      accept: async (snapshot, issue, replacement) => {
        try { await applyReviewEdit(snapshot, issue, replacement, true); }
        catch { lastLiveText = undefined; previewChanged = true; }
      }
    });
    window.addEventListener('pagehide', () => void documentHost.annotations.update(null, []).catch(() => {}));
  }
  $('auto-open-label').hidden = !documentHost.isWord;
  if (documentHost.isWord) $('auto-open').checked = documentHost.getData(autoOpenKey) === true;
  try { $('auto-model').checked = localStorage.getItem(automaticReviewKey) !== 'false'; } catch { /* Use the default. */ }
  if(capabilities.remote) {
    $('remote-notice').hidden=false;
    $('auto-model').checked=$('live-review').checked=false;
    setCopy($('live-review').parentElement.querySelector('span'),label('Live review on Windows','实时全文校对（发往 Windows）'));
  }
  applyCapabilities();
  // Only the latest explicit trial edit is reversible. Never persist the source or undo across a changed document.
  const restoreTrial = $('trial-restore');
  let trialEdit;
  const writeTrial = async (snapshot, edit) => {
    const track = $('tracked-edits').checked;
    if (documentHost.replaceReview) await documentHost.replaceReview(snapshot,[edit],{track});
    else await documentHost.replace(snapshot,edit,edit.replacement);
    lastLiveText = undefined; previewChanged = true;
  };
  restoreTrial.onclick = () => run(restoreTrial,async () => {
    if (!trialEdit || pendingEdits) return;
    pendingEdits++;
    try {
      const fresh = await documentHost.read('document');
      if (fresh.text !== trialEdit.after) throw uiError('Document changed. Undo cancelled.', '正文已变化，未还原。');
      await writeTrial(fresh,trialEdit.inverse[0]);
      trialEdit = undefined; restoreTrial.hidden = true;
      message(label('Original restored.','已还原对照修改前的文本。'));
    } finally { pendingEdits--; void liveReview(); }
  },label('Restoring…','正在还原…'));
  selectionTools = initSelectionTools({ documentHost, capabilities, getProfile: () => profile, onBusyChange: prioritizePassage, apply: async (snapshot, issue, replacement, mode) => {
    pendingEdits++;
    try {
      if(mode==='chem-compare'){
        const start = snapshot.offset ?? snapshot.base;
        if(snapshot.scope!=='selection'||!Number.isSafeInteger(start))throw uiError('Select a sentence in the main body or use Copy.', '请选中正文单句，或使用复制。');
        const body = await documentHost.read('document');
        const edit = {start:start+issue.start,original:issue.original,replacement};
        const plan = reviewPlan(body.text,[edit]);
        await writeTrial(body,edit);
        trialEdit=plan;
        restoreTrial.hidden=false;
        return true;
      }
      await documentHost.replace(snapshot, issue, replacement, { track: $('tracked-edits').checked });
      return await record(mode === 'zh-en' || mode === 'en-zh' ? 'Translation' : 'AI rewrite', replacement);
    } finally {
      pendingEdits--;
      lastLiveText = undefined;
      previewChanged = true;
      void liveReview();
    }
  } });
  initSnippets();
  initCitations(documentHost, record);
  initUpdates({ busy: () => pendingEdits > 0 || interactivePassageBusy || reviewBusy || (modelInFlight && !automaticModelRequest),
    activeTab: () => activePanel, switchPanel });
  updateHistory();
  currentScan = documentHost.getData(scanKey);
  if (currentScan && capabilities.plagiarism) {
    void pollScan(currentScan, originalityVersion, 1).catch(error => originality.append(resultCard(label('Web scan unavailable', '无法进行网页查重'), wording(error.message))));
  }
  await liveReview();
  setInterval(liveReview, 2600);
} catch (error) {
  message(error.message, true);
} finally {
  $('tool-panels').removeAttribute('inert');
  $('tool-panels').removeAttribute('aria-busy');
}
