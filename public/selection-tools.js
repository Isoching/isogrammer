import { quickPassageSuggestion, sentences, translationDirection, words } from './analysis.js';
import { isTranslation as translationMode } from './translation.js';
import { readCounts, recordChoice } from './edit-preferences.js';
import { wordDiff } from './review-diff.js';
import { $, activityMessage, api, button, copyText, el, message, resultCard, run, label, setCopy, textLabel, translate, uiError, wording } from './ui.js';

const singleModes = new Set(['chem-compare', 'shorten', 'expand', 'zh-en', 'en-zh']);
const depthKey = 'isogrammer-rewrite-depth-v1';
const instantKey = 'isogrammer-instant-translation-v1';
const bilingual = value => label(value.en, value.zh);

function showDiagnosis(host, answer) {
  if (!answer.issues) return;
  const note = el('div', 'edit-diagnosis');
  const section = [...$('review-section').options].find(option => option.value === answer.section);
  const from = answer.route === 'local' ? label('Local rules', '本地规则') :
    answer.route === 'fast' ? label('Fast model', '快速模型') :
    answer.usedContext ? label('Context used', '已参考上下文') : label('Selection only', '仅使用选区');
  note.append(el('strong', '', from));
  if (section && answer.usedContext) {
    note.append(' · ', el('span', '', textLabel(section)));
  }
  for (const issue of answer.issues) note.append(el('p', '', bilingual(issue)));
  if (answer.reviewScience) note.append(el('p', 'hint', label('After automated checks, please confirm the scientific meaning.',
    '已做自动核对，请再确认科学含义。')));
  host.append(note);
}

function comparison(original, option) {
  const details = el('details', 'review-comparison');
  const changes = el('div', 'change');
  for (const { kind, text } of wordDiff(original, option)) {
    changes.append(kind === 'equal' ? text : el(kind === 'insert' ? 'ins' : 'del', '', text));
  }
  details.append(el('summary', '', label('Show changes', '查看差异')), changes);
  return details;
}

function refinementControl(submit) {
  const details = el('details', 'refine-edit');
  const input = el('textarea');
  input.maxLength = 400;
  input.rows = 2;
  setCopy(input, label('Editing instructions', '补充改写要求'), 'aria-label');
  setCopy(input, label('e.g. Lead with the finding', '例如，先写实验结果，保留原文语气'), 'placeholder');
  const send = button(label('Refine this version', '按要求再改'), 'secondary', () => {
    if (input.value.trim()) submit(input.value.trim());
  });
  send.disabled = true;
  input.addEventListener('input', () => { send.disabled = !input.value.trim(); });
  details.append(el('summary', '', label('Refine this version', '继续修改这一版')), input, send);
  return details;
}

function passageReason(mode, original, replacement, local) {
  if (local) {
    const messages = local.messages;
    return label(messages.join(' '), messages.map(item => translate(wording(item), 'zh-CN')).join(' '));
  }
  if (mode === 'en-zh') return label('Render the selected English text in Simplified Chinese.', '把选中的英文译成简体中文。');
  if (mode === 'zh-en') return label('Render the selected Chinese text in English.', '把选中的中文译成英文。');
  const before = words(original).length;
  const after = words(replacement).length;
  const sentenceCount = sentences(replacement).length;
  if (sentenceCount > sentences(original).length) return label(`Break the passage into ${sentenceCount} sentences for easier reading.`, `将原文拆成 ${sentenceCount} 句，便于逐句阅读。`);
  if (mode === 'expand') return label('Spell out the abbreviation or elaborate on wording already in the source.', '展开缩写或补足原文已有的表达。');
  if (mode === 'conversational' || mode === 'friendly') return label('Use familiar phrasing suitable for explaining the same point aloud.', '用日常交流中更自然的措辞表达同一层意思。');
  if (mode === 'academic') return label('Use the formal, restrained phrasing of a research manuscript.', '采用科研论文中更正式、克制的表达。');
  if (mode === 'professional') return label('Adjust the phrasing for a more formal register.', '调整措辞，使语气更正式。');
  if (after < before) return label(`Use ${before - after} fewer words to make the wording more concise.`, `减少 ${before - after} 个词，使表达更简洁。`);
  return label('Recast the phrasing to match the chosen editing style.', '按选定的编辑风格调整措辞或语序。');
}

const paragraphShape = text => text.split(/\r\n?|\n/).map(line => Boolean(line)).join(',');

export function initSelectionTools({ documentHost, capabilities, getProfile, apply, onBusyChange }) {
  const panel = $('selection-tools');
  const excerpt = $('selected-excerpt');
  const status = $('selection-progress');
  const translateSelection = $('translate-selection');
  const instant = $('instant-translation');
  try { instant.checked = localStorage.getItem(instantKey) !== 'false'; } catch { /* Local lookup is enabled by default. */ }
  if(capabilities.remote) instant.checked=false;
  setCopy(instant, capabilities.remote ? label('Send selections to Windows for translation.', '将选区发往 Windows 主机翻译。') : label('Translate automatically on this device. Cloud translation requires a click.',
    '自动翻译只在本机运行，使用云端翻译需要点击。'), 'title');
  const polish = $('toggle-selection-polish');
  const styles = $('selection-polish');
  const rewriteStatus = $('rewrite-progress');
  const quick = $('selection-result');
  const results = $('rewrite-result');
  const direction = $('rewrite-direction');
  const count = $('rewrite-count');
  const depthButtons = [...$('rewrite-depth').querySelectorAll('[data-depth]')];
  let depth = 'smart';
  try {
    const saved = localStorage.getItem(depthKey);
    if (depthButtons.some(button => button.dataset.depth === saved)) depth = saved;
  } catch { /* Use Smart on first launch. */ }
  const controls = [...panel.querySelectorAll('[data-passage]')];
  let selection;
  let observed;
  let skipReviewText;
  let version = 0;
  let selectionRead = 0;
  let timer;
  let translationTimer;
  let active;
  let reading = false;
  const cache = new Map();
  const translations = new Map();
  const translationKey = (text, mode) => JSON.stringify([mode, text, getProfile().dialect, capabilities.academicProvider]);
  const availableTranslation = (text, mode) => quickPassageSuggestion(text, mode, getProfile())?.replacement ??
    translations.get(translationKey(text, mode))?.options[0];
  const history = new Map([[quick, []], [results, []]]);
  const readSelection = () => documentHost.readSelectionForTools?.() ?? documentHost.read('selection');
  const selectionKey = snapshot => JSON.stringify([snapshot.offset ?? snapshot.base, snapshot.text]);
  const sameTarget = (a, b) => a.snapshot.scope === b.snapshot.scope && selectionKey(a.snapshot) === selectionKey(b.snapshot) &&
    a.issue.start === b.issue.start && a.issue.original === b.issue.original;
  const allowContext = () => depth !== 'quick' && (capabilities.academicProvider === 'Ollama' ||
    capabilities.academicProvider === 'OpenAI' && getProfile().cloudContext === true);

  function renderDepth() {
    for (const button of depthButtons) button.setAttribute('aria-pressed', String(button.dataset.depth === depth));
    const depthNote = depth === 'quick' ? label('Quick edits use the selection only.', '快速改写只读取选中文字。') :
      depth === 'deep' ? label('Deep compares more options using the main model.', '深度改写会让主模型比较更多候选，耗时较长。') :
        label('Smart diagnoses the text and ranks suggestions.', '智能改写先诊断原文，再对候选排序。');
    const provider = capabilities.academicProvider;
    const privacy = provider === 'OpenAI' ? (allowContext() ?
      label('OpenAI receives the selection, heading, nearby text and preferences.', '会将选区、章节标题、邻近正文和偏好发送给 OpenAI。') :
      label('OpenAI receives the selection and preferences.', '会将选区和偏好发送给 OpenAI。')) :
      capabilities.remote ? label('Windows processes the selection and any enabled context.', '选区和启用的上下文将交给 Windows 主机处理。') :
      provider === 'Ollama' ? (allowContext() ? label('Ollama can use nearby text locally.', '本地 Ollama 可参考邻近正文。') :
        label('Runs locally with Ollama.', '使用本地 Ollama。')) :
        label('Configure a model to go beyond local rules.', '配置模型后可使用本地规则之外的改写功能。');
    setCopy($('rewrite-depth-note'), label(depthNote.en + ' ' + privacy.en, depthNote['zh-CN'] + privacy['zh-CN']));
    if (selection) announce(status, privacy);
  }

  function preferencesChanged(depthOnly = false) {
    clearTimeout(translationTimer);
    if (active) cancel(active.host);
    cache.clear();
    if (!depthOnly) translations.clear();
    for (const host of [quick, results]) { history.set(host, []); host.replaceChildren(); host.hidden = true; }
    announce(rewriteStatus);
    renderDepth();
    refreshControls();
    queueTranslation();
  }

  for (const button of depthButtons) button.addEventListener('click', () => {
    if (button.dataset.depth === depth) return;
    depth = button.dataset.depth;
    try { localStorage.setItem(depthKey, depth); } catch { /* Session only. */ }
    preferencesChanged(true);
  });

  function announce(notice, text = '', cancel) {
    notice.replaceChildren(el('span', '', wording(text)));
    if (cancel) notice.append(' ', button(label('Cancel', '取消'), 'text-button', cancel));
    notice.hidden = !text;
  }

  function cancel(host) {
    if (active?.host !== host) return;
    const request = active;
    active = undefined;
    request.controller.abort();
    announce(request.notice);
    if (request.busy) onBusyChange(false);
  }

  function close() {
    clearTimeout(translationTimer);
    version++;
    cancel(quick);
    panel.hidden = true;
    showPolish(false);
    quick.hidden = true;
    quick.replaceChildren();
    history.set(quick, []);
    selection = undefined;
  }

  async function updateSelection(revision) {
    if (document.hidden || reading) return;
    reading = true;
    let snapshot;
    try { snapshot = await readSelection(); }
    finally { reading = false; }
    if (selectionRead !== revision) {
      void updateSelection(selectionRead).catch(() => {});
      return;
    }
    const key = selectionKey(snapshot);
    if (skipReviewText && snapshot.text === skipReviewText) {
      observed = key;
      skipReviewText = undefined;
      return;
    }
    if (observed === key) return;
    skipReviewText = undefined;
    observed = key;
    close();
    if (!snapshot.text.trim()) return;
    selection = { snapshot, issue: { original: snapshot.text, start: 0 }, language: translationDirection(snapshot.text) };
    excerpt.textContent = snapshot.text.trim().slice(0, 120);
    panel.hidden = false;
    renderDepth();
    refreshControls();
    queueTranslation();
  }

  function queueTranslation() {
    clearTimeout(translationTimer);
    const selected = selection;
    const mode = selected?.language;
    if (!instant.checked || !mode || active) return;
    const text = selected.snapshot.text.trim();
    if (text.length > 4000 || /[\v\f\u0007\ufffc]/.test(text)) return;
    const local = availableTranslation(text, mode);
    if (!local && capabilities.academicProvider !== 'Ollama') return;
    // Selection reads have already settled for 90 ms. Start local lookups right
    // away and give a drag another 110 ms to settle before running inference.
    translationTimer = setTimeout(() => {
      if (selection === selected && !active && instant.checked && !document.hidden) {
        void generate(quick, mode, undefined, true);
      }
    }, local ? 0 : 110);
  }

  instant.addEventListener('change', () => {
    try { if(!capabilities.remote) localStorage.setItem(instantKey, String(instant.checked)); } catch { /* Session only. */ }
    if (!instant.checked && active?.automatic) cancel(quick);
    queueTranslation();
  });

  function refreshControls() {
    const selected = selection?.snapshot.text.trim();
    const local = mode => selected && quickPassageSuggestion(selected, mode, getProfile());
    for (const control of controls) {
      const trial = control.dataset.passage === 'chem-compare';
      control.hidden = trial && !!capabilities.remote;
      control.disabled = trial ? !!capabilities.remote : !capabilities.ai && !local(control.dataset.passage);
    }
    polish.disabled = controls.every(control => control.disabled);
    const mode = selection?.language;
    translateSelection.disabled = !mode || (!capabilities.ai && !local(mode));
    setCopy(translateSelection, mode === 'zh-en' ? label('Translate to English', '翻译成英文') :
      mode === 'en-zh' ? label('Translate to Chinese', '翻译成中文') : label('Translate', '翻译'));
    $('run-rewrite').disabled = !canRun(direction.value);
  }

  const canRun = mode => capabilities.ai || singleModes.has(mode) || ['professional', 'rewrite', 'clarity'].includes(mode);

  function showPolish(open) {
    styles.hidden = !open;
    polish.setAttribute('aria-expanded', String(open));
  }

  function scheduleSelection() {
    clearTimeout(timer);
    const revision = ++selectionRead;
    timer = setTimeout(() => void updateSelection(revision).catch(() => {
      if (selectionRead === revision) close();
    }), 90);
  }

  async function showOptions(host, target, mode, isCurrent, request, follow) {
    const { snapshot, issue } = target;
    if (snapshot.scope === 'paragraph' && issue.original.length > 240) throw new Error('Select the entire sentence in Word to edit a passage this long.');
    if (issue.original.length > 4000) throw new Error('Select up to 4,000 characters at a time.');
    const source = issue.original;
    if (/[\v\f\u0007\ufffc]/.test(source)) throw uiError('Select text within one regular part of the document.', '请选择同一段普通正文中的文字。');
    const original = source.trim();
    const leading = source.slice(0, source.indexOf(original));
    const trailing = source.slice(leading.length + original.length);
    const preferences = getProfile();
    const more = Boolean(follow?.previous);
    const isTranslation = translationMode(mode);
    const trial = mode === 'chem-compare';
    const context = !trial && !isTranslation && allowContext() ? await documentHost.passageContext(snapshot, issue) : undefined;
    request.controller.signal.throwIfAborted();
    if (follow?.usedContext && JSON.stringify(context) !== JSON.stringify(follow.context)) {
      throw uiError('Nearby text changed. Run the tool again.', '上下文已变化，请重新获取建议。');
    }
    const data = isTranslation ? {
      text: original, mode, preferences: { dialect: preferences.dialect }, quick: true, reportRoute: true,
      expectedProvider: capabilities.academicProvider ?? null, automaticTranslation: request.automatic
    } : { text: original, mode, count: Number(count.value), preferences, quick: !more, depth, context,
      expectedProvider: capabilities.academicProvider ?? null,
      allowCloudContext: capabilities.academicProvider === 'OpenAI' && preferences.cloudContext === true,
      previous: follow?.previous, refinement: follow?.refinement,
      learned: preferences.learnEdits && depth !== 'quick' ? readCounts() : undefined };
    const store = isTranslation ? translations : cache;
    const key = isTranslation ? translationKey(original, mode) : JSON.stringify(data);
    const local = !trial && !follow && (isTranslation || depth === 'quick' || !capabilities.ai) && quickPassageSuggestion(original, mode, preferences);
    const cached = !trial && !local && store.get(key);
    let answer = local ? { options: [local.replacement], requested: 1, quick: true } : cached;
    if (!answer) {
      if (!request.busy) { request.busy = true; onBusyChange(true); }
      if (trial) {
        const { candidates } = await api('chem-compare', {text: original}, 200000, request.controller.signal);
        const changes = candidates.filter(item => item.change);
        const options = [...new Set(changes.map(item => item.result))];
        const name = item => item.model === 'base' ? label('Base model','原模型') : label('LoRA trial','微调版');
        const labels = options.map(text => changes.length === 2 && options.length === 1 ?
          label('Both models agree','两版一致') : name(changes.find(item => item.result === text)));
        const issues = candidates.map(item => {
          const model = name(item);
          return item.reason ? label(model.en+' blocked by safety checks. Original retained.',model['zh-CN']+'未通过核对，已保留原句。') :
            item.change ? label(model.en+' has a suggestion.',model['zh-CN']+'提供了改稿。') :
              label(model.en+' kept the original.',model['zh-CN']+'保留原句。');
        }).map(text=>({en:text.en,zh:text['zh-CN']}));
        answer = {options,labels,issues,requested:options.length,reviewScience:true,keep:!options.length};
      } else answer = await api('passage-edit', data, 390000, request.controller.signal);
      request.controller.signal.throwIfAborted();
      const shape = paragraphShape(source);
      const returned = answer.options;
      answer.options = [...new Set(returned)].filter(option => typeof option === 'string' && option.trim() && option.trim() !== original &&
        !/[\v\f\u0007\ufffc]/.test(option) && paragraphShape(leading + option + trailing) === shape);
      if (answer.choices) answer.choices = answer.options.map(option => answer.choices[returned.indexOf(option)]);
      if (!trial && answer.options.length) {
        store.set(key, answer);
        if (store.size > (isTranslation ? 128 : 32)) store.delete(store.keys().next().value);
      }
      if (isTranslation && host === quick && selectionKey(await readSelection()) !== selectionKey(snapshot)) {
        scheduleSelection();
        return;
      }
    }
    if (!isCurrent() || active !== request) return;
    const { options, requested } = answer;
    if (follow && !options.length && !host.hidden) {
      announce(request.notice, label('There are no additional verified alternatives.', '没有找到其他通过检查的候选。'));
      return;
    }
    const versions = history.get(host);
    if (follow) {
      versions.push([...host.childNodes]);
      if (versions.length > 5) versions.shift();
    }
    host.replaceChildren();
    host.scrollTop = 0;
    if (versions.length) host.append(button(label('← Previous version', '← 返回上一版'), 'text-button', () => {
      cancel(host);
      const previous = versions.pop();
      if (previous) host.replaceChildren(...previous);
      if (!versions.length) host.querySelector('.back-version')?.remove();
      host.scrollTop = 0;
    }));
    if (versions.length) host.firstElementChild.classList.add('back-version');
    showDiagnosis(host, answer);
    if (isTranslation && !options.length) host.append(el('p', 'empty', label('No reliable translation found. Try selecting the surrounding sentence.', '译文未通过核对，请尝试选中完整句子。')));
    else if (trial && answer.keep) host.append(el('p','empty',label('Original retained. Use More academic for standard editing.','已保留原文。点「更学术」可使用常规模式。')));
    else if (answer.keep) host.append(el('p', 'empty', label('Keep the original. The model found no clear improvement.', '建议保留原文。模型没有找到明显更好的表达。')));
    else if (!options.length) host.append(el('p', 'empty', label('No option met the checks for preserving the original text. Try a shorter selection.', '没有候选通过原意保留检查。请尝试较短的选区。')));
    else if (options.length < requested) host.append(el('p', 'hint', label(`The model returned ${options.length} distinct options that passed the checks.`,
      `模型返回了 ${options.length} 个通过检查的不同候选。`)));
    let applying = false;
    options.forEach((option, index) => {
      const choice = answer.choices?.[index];
      const title = isTranslation ? (mode === 'en-zh' ? label('Chinese translation', '中文译文') : label('English translation', '英文译文')) :
        choice ? label(`${index ? 'Option ' + (index + 1) : 'Recommended'} · ${choice.strategy.en}`,
        `${index ? '候选 ' + (index + 1) : '推荐'} · ${choice.strategy.zh}`) :
        local ? label('Local suggestion', '本地建议') : options.length > 1 ? label(`Option ${index + 1}`, `候选 ${index + 1}`) : label('Suggested text', '建议文字');
      const card = resultCard(trial ? answer.labels[index] : title, option);
      if (choice && !index) card.classList.add('recommended');
      card.querySelector('.output').dir = 'auto';
      if (isTranslation) {
        card.classList.add('translation-card');
        const origin = local ? label('Offline dictionary', '离线词典') : cached ? label('Cached', '已缓存') :
          answer.route === 'fast' ? label('Fast model', '快速模型') : label('Main model', '主模型');
        card.prepend(el('span', 'tag', origin));
      } else {
        if(!trial)card.append(el('p', 'hint', choice ? bilingual(choice.reason) : passageReason(mode, original, option, local)));
        const diff = comparison(original, option);
        if (trial) diff.open = true;
        card.append(diff);
      }
      const actions = el('div', 'button-row');
      actions.append(button(label('Confirm change', '确认修改'), 'primary', event => run(event.currentTarget, async () => {
        if (applying || !isCurrent()) return;
        applying = true;
        try {
          cancel(host);
          if (!sameTarget(target, await documentHost.passage())) {
            throw uiError('The selection or sentence changed. Run the tool again.', '选区或光标所在句已变化，请重新获取建议。');
          }
          if (answer.usedContext && JSON.stringify(await documentHost.passageContext(snapshot, issue)) !== JSON.stringify(context)) {
            throw uiError('Nearby text changed. Run the tool again.', '上下文已变化，请重新获取建议。');
          }
          if (!isCurrent() || !host.contains(card)) return;
          const saved = await apply(snapshot, issue, `${leading}${option}${trailing}`, mode);
          if (choice && !isTranslation && getProfile().learnEdits) recordChoice(choice.key, answer.choices.map(item => item.key));
          if (host === quick && isCurrent()) close();
          host.hidden = true;
          host.replaceChildren();
          history.set(host, []);
          message(activityMessage('Change applied.', '已应用更改。', saved));
        } finally { applying = false; }
      }, label('Applying…', '正在应用…'))));
      actions.append(button(label('Copy', '复制'), 'secondary', event => run(event.currentTarget, () => copyText(option), label('Copying…', '正在复制…'))));
      card.append(actions);
      if (choice && !isTranslation && capabilities.ai) {
        card.append(refinementControl(instruction => void generate(host, mode, {
          target, context, usedContext: answer.usedContext, refinement: { draft: option, instruction }
        })));
      }
      host.append(card);
    });
    if (!more && !singleModes.has(mode) && capabilities.ai && (answer.quick || local)) {
      host.append(button(label('More alternatives', '更多候选'), 'secondary', () => void generate(host, mode, {
        target, context, usedContext: answer.usedContext, previous: options[0] || original, refinement: follow?.refinement
      })));
    }
    host.hidden = false;
  }

  async function generate(host, mode, follow, automatic = false) {
    clearTimeout(translationTimer);
    const previousTarget = follow?.target;
    const atSelection = host === quick;
    const selected = selection;
    const revision = version;
    if (atSelection && !selected) return;
    if (active?.host === host && active.mode === mode && translationMode(mode)) return;
    if (active) cancel(active.host);
    if (!previousTarget) { history.set(host, []); host.hidden = true; host.replaceChildren(); }
    const request = { host, mode, automatic, busy: !translationMode(mode), controller: new AbortController(), notice: atSelection ? status : rewriteStatus };
    active = request;
    if (request.busy) onBusyChange(true);
    if (!automatic) message();
    announce(request.notice, mode === 'chem-compare' ? label('Verifying local weights and comparing two edits…','正在校验本机权重并生成两稿…') : translationMode(mode) ? label('Translating…', '正在翻译…') :
      follow?.refinement && !follow.previous ? label('Refining against the original…', '正在对照原文继续改写…') :
      previousTarget ? label('Checking more alternatives…', '正在核对更多候选…') :
      label('Preparing a suggestion…', '正在准备建议…'), () => cancel(host));
    const isCurrent = () => atSelection ? version === revision : direction.value === mode;
    try {
      const target = atSelection ? selected : await documentHost.passage();
      if (atSelection && !(automatic && availableTranslation(selected.snapshot.text.trim(), mode)) &&
          selectionKey(await readSelection()) !== selectionKey(selected.snapshot)) {
        scheduleSelection();
        throw new Error('The selection changed. Select the text and run the tool again.');
      }
      if (previousTarget && !sameTarget(target, previousTarget)) {
        throw new Error('The selection changed. Select the text and run the tool again.');
      }
      if (active !== request || !isCurrent()) return;
      await showOptions(host, target, mode, isCurrent, request, follow);
      if (active === request && request.notice.querySelector('button')) announce(request.notice);
    } catch (error) {
      if (active === request && isCurrent()) announce(request.notice, error.message);
    } finally {
      if (active === request) {
        active = undefined;
        if (request.busy) onBusyChange(false);
      }
    }
  }

  $('close-selection-tools').addEventListener('click', close);
  translateSelection.addEventListener('click', () => {
    if (selection?.language) void generate(quick, selection.language);
  });
  for (const event of ['pointerenter', 'focus', 'click']) polish.addEventListener(event, () => showPolish(true));
  panel.addEventListener('pointerleave', () => {
    if (!styles.contains(document.activeElement)) showPolish(false);
  });
  panel.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || styles.hidden) return;
    event.preventDefault();
    if (styles.contains(document.activeElement)) polish.focus();
    showPolish(false);
  });
  for (const control of controls) control.addEventListener('click', () => void generate(quick, control.dataset.passage));
  $('run-rewrite').addEventListener('click', () => void generate(results, direction.value));
  direction.addEventListener('change', () => {
    cancel(results);
    history.set(results, []);
    announce(rewriteStatus);
    $('rewrite-count-label').hidden = singleModes.has(direction.value);
    results.hidden = true;
    results.replaceChildren();
    refreshControls();
  });
  renderDepth();
  refreshControls();
  documentHost.onSelectionChanged(scheduleSelection);
  window.addEventListener('pagehide', () => {
    clearTimeout(timer);
    clearTimeout(translationTimer);
    if (active) cancel(active.host);
  }, { once: true });
  if (documentHost.isWord) {
    const poll = setInterval(() => {
      if (reading || document.hidden) return;
      void updateSelection(selectionRead).catch(() => {});
    }, 900);
    window.addEventListener('pagehide', () => clearInterval(poll), { once: true });
  }
  scheduleSelection();
  return {
    preferencesChanged,
    availableTranslation,
    skipReviewSelection(issue) {
      skipReviewText = issue.original;
      close();
    }
  };
}
