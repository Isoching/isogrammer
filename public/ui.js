const preferenceKey = 'isogrammer-interface-language-v1';
const defaultLanguage = 'zh-CN';
const localized = new WeakMap();
const fields = ['textContent', 'aria-label', 'title', 'placeholder', 'label'];
let language = defaultLanguage;

try {
  if (localStorage.getItem(preferenceKey) === 'en') language = 'en';
} catch { /* Use the default language when storage is unavailable. */ }

export const label = (en, zh) => ({ en, 'zh-CN': zh });
export const translate = (value, locale = language) => typeof value === 'object' && value !== null ? value[locale] : value;
export const interfaceLanguage = () => language;

export function wording(value) {
  if (typeof value !== 'string') return value;
  const direct = chineseCopy.get(value);
  if (direct) return label(value, direct);
  const location = /^(Header|Footer) · (?:(?:section (\d+))(?:, )?)?(first page|even pages)?$/.exec(value);
  if (!location) return value;
  const [, area, section, page] = location;
  const details = [section && `第 ${section} 节`, { 'first page': '首页', 'even pages': '偶数页' }[page]].filter(Boolean);
  return label(value, [chineseCopy.get(area), ...details].join(' · '));
}

function write(node, field, value) {
  const text = translate(value);
  if (field === 'textContent') node.textContent = text;
  else node.setAttribute(field, text);
}

export function setCopy(node, value, field = 'textContent') {
  let entries = localized.get(node);
  if (typeof value === 'object' && value !== null) {
    if (!entries) {
      entries = new Map();
      localized.set(node, entries);
      node.setAttribute('data-localized', '');
    }
    entries.set(field, value);
  } else entries?.delete(field);
  write(node, field, value);
}

export const textLabel = node => localized.get(node)?.get('textContent') ?? node.textContent;

export function initializeLanguage() {
  document.documentElement.lang = language;
  for (const [index, field] of fields.entries()) {
    const attribute = index === 0 ? 'data-zh' : `data-zh-${field}`;
    for (const node of document.querySelectorAll(`[${attribute}]`)) {
      const english = index === 0 ? node.textContent : node.getAttribute(field);
      setCopy(node, label(english, node.getAttribute(attribute)), field);
    }
  }
}

export function setInterfaceLanguage(value) {
  language = value === 'en' ? 'en' : defaultLanguage;
  document.documentElement.lang = language;
  for (const node of document.querySelectorAll('[data-localized]')) {
    for (const [field, copy] of localized.get(node) ?? []) write(node, field, copy);
  }
  try {
    localStorage.setItem(preferenceKey, language);
    return true;
  } catch { return false; }
}

export const $ = id => document.getElementById(id);
export const uiError = (en, zh) => new Error(translate(label(en, zh)));

export function activityMessage(en, zh, saved) {
  return label(en + (saved ? '' : ' The activity record could not be saved.'), zh + (saved ? '' : '活动记录未能保存。'));
}

export function el(tag, className = '', text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) setCopy(node, text);
  return node;
}

export function button(text, className, onClick) {
  const node = el('button', className, text);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

export function message(text = '', error = false) {
  const box = $('message');
  setCopy(box, error ? wording(text) : text);
  box.hidden = !text;
  box.classList.toggle('error', error);
}

let activeLink;
export async function api(path, body, timeout = 100000, cancel) {
  const headers = { 'X-Isogrammer': '1' };
  if(activeLink) headers['X-Isogrammer-Link']=activeLink;
  const prefix=document.documentElement.hasAttribute('data-remote-web')?'/api/word/':'/api/';
  const deadline = AbortSignal.timeout(timeout);
  const options = { headers, signal: cancel ? AbortSignal.any([cancel, deadline]) : deadline };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    options.method = 'POST';
    options.body = JSON.stringify(body);
  }
  let response;
  try { response = await fetch(prefix+path, options); }
  catch {
    cancel?.throwIfAborted();
    if (deadline.aborted) throw uiError('This request took too long. Try a shorter selection or retry.', '处理超时。请尝试更短的选区或重试。');
    throw uiError('Isogrammer could not reach the local service. Check that it is running and try again.', '无法连接 Isogrammer 本地服务。请确认服务正在运行后重试。');
  }
  const result = await response.json();
  if(path==='status' && response.ok) activeLink=result.remoteSession;
  if (!response.ok) throw new Error(result.error ?? 'Could not complete the request.');
  return result;
}

export async function run(control, action, verb = label('Working…', '处理中…')) {
  if (control.disabled) return;
  const previousLabel = textLabel(control);
  control.disabled = true;
  control.setAttribute('aria-busy', 'true');
  setCopy(control, verb);
  message();
  try { await action(); }
  catch (error) { message(error.message, true); }
  finally {
    setCopy(control, previousLabel);
    control.disabled = false;
    control.removeAttribute('aria-busy');
  }
}

export function resultCard(title, text, className = 'output') {
  const card = el('article', 'result-card');
  card.append(el('h2', '', title));
  if (text !== undefined) card.append(el('p', className, text));
  return card;
}

export function safeLink(url, title) {
  try {
    const parsed = new URL(url);
    if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) return null;
    const link = el('a', 'source-link', title);
    link.href = parsed.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  } catch { return null; }
}

export async function copyText(text) {
  if (!navigator.clipboard?.writeText) throw uiError('Clipboard access is unavailable. Select the result and use Copy.', '无法访问剪贴板。请选择结果并手动复制。');
  try { await navigator.clipboard.writeText(text); }
  catch { throw uiError('Clipboard access was denied. Select the result and use Copy.', '剪贴板访问被拒绝。请选择结果并手动复制。'); }
  message(label('Copied.', '已复制。'));
}

// Fixed review messages, categories and errors emitted by the application.
const chineseCopy = new Map([
  ["All categories", "全部类别"],
  ["Spelling", "拼写"],
  ["Grammar", "语法"],
  ["Punctuation", "标点"],
  ["Clarity", "清晰度"],
  ["Fluency", "流畅性"],
  ["Inclusive language", "包容性用语"],
  ["Terminology", "术语"],
  ["Style", "风格"],
  ["Tone", "语气"],
  ["Academic style", "学术风格"],
  ["Sentence structure", "句子结构"],
  ["Concision", "精简"],
  ["Paraphrase", "换种表达"],
  ["Expansion", "扩写"],
  ["Local", "本地规则"],
  ["Academic corpus", "学术表达库"],
  ["Personal style", "个人风格"],
  ["Abstract", "摘要"],
  ["Introduction", "引言"],
  ["Methods", "方法"],
  ["Results", "结果"],
  ["Discussion", "讨论"],
  ["Supplementary Information", "补充材料"],
  ["Reviewer response", "审稿回复"],
  ["Unclassified", "未分类"],
  ["The model provider changed. Reopen the pane before continuing.", "模型提供方已变化，请重新打开侧栏后再试。"],
  ["Header", "页眉"],
  ["Footer", "页脚"],
  ["Footnotes", "脚注"],
  ["Endnotes", "尾注"],
  ["Academic edit", "学术润色"],
  ["AI edit", "AI 编辑"],
  ["Proofreading edit", "校对修改"],
  ["Translation", "翻译"],
  ["AI rewrite", "AI 改写"],
  ["AI generation", "AI 生成"],
  ["Snippet", "片段"],
  ["Footnote", "脚注"],
  ["Citation", "引文"],
  ["Bibliography", "参考书目"],
  ["References", "参考文献"],
  ["Works Cited", "引用文献"],
  ["Check whether this word needs to appear twice.", "检查是否需要重复这个词。"],
  ["Match the verb to the number of the subject.", "让动词与主语的单复数保持一致。"],
  ["Capitalize the first-person pronoun I.", "第一人称代词 I 应大写。"],
  ["Correct a common spelling error.", "更正常见拼写错误。"],
  ["Use one space between words.", "词与词之间保留一个空格。"],
  ["Remove the space before punctuation.", "删除标点前的空格。"],
  ["Consider a shorter phrase.", "可以用更简短的表达。"],
  ["Consider gender-neutral wording.", "可以使用性别中立的措辞。"],
  ["This sentence is long. Consider splitting it into two.", "句子较长，可考虑拆成两句。"],
  ["Use the phrasing in your writing preferences.", "使用你在写作偏好中设定的措辞。"],
  ["Check the spelling or add this word to your dictionary.", "请检查拼写，或将这个词加入个人词典。"],
  ["Put the comparison in its own sentence to make both measured values easier to read.", "将对照样品的结果单独成句，便于核对两个测量值。"],
  ["Split two independent clauses into separate sentences for readability.", "将两个独立分句拆成两句，让各自的信息更易读。"],
  ["Use the bilingual glossary translation for this term.", "采用双语术语表中这个词的对应译法。"],
  ["Use a familiar verb phrase to describe the repeated action.", "用日常交流中更常用的动词短语描述重复操作。"],
  ["State the purpose first, followed by the experimental action.", "先说明研究目的，再交代为实现该目的所做的实验操作。"],
  ["This time expression places the research action in the past.", "句中的时间表达表明这项研究操作发生在过去。"],
  ["This time expression places the research action in the future.", "句中的时间表达表明这项研究操作将在未来发生。"],
  ["The nearby verb describes the same sequence of research actions in a different tense.", "附近的动词描述的是同一组研究操作，但使用了不同时态。"],
  ["The earlier time expression places this sequence of research actions in the past.", "前文的时间表达将这组研究操作置于过去，建议使用过去时。"],
  ["Review the full-sentence suggestion.", "请检查整句修改建议。"],
  ["Lead with the observed result, then give the figure or table reference.", "先陈述观察到的结果，再附上图表引用。"],
  ["GPU normally denotes permeance in membrane reporting. Confirm the normalization before applying.", "在膜性能报告中，GPU 通常用于表示 permeance。应用前请确认归一化方式。"],
  ["Barrer normally denotes permeability in membrane reporting. Confirm the normalization before applying.", "在膜性能报告中，Barrer 通常用于表示 permeability。应用前请确认归一化方式。"],
  ["Use the full document label when referring to the supplementary file.", "引用补充文件时，请使用完整的文档名称。"],
  ["Use plain wording for the role of the apparatus.", "用直白的措辞描述装置的作用。"],
  ["Use a conventional methods phrase before the instrument or technique.", "在仪器或技术名称前使用方法部分的常见表达。"],
  ["Introduce the display with a concise reference.", "用简短的措辞引出图表。"],
  ["Name the component directly.", "直接写出该组分的名称。"],
  ["Use an infinitive to state the purpose.", "用不定式说明目的。"],
  ["Use a shorter causal connector without changing the claim.", "使用更短的因果连接词，保留原有论述。"],
  ["Keep the purpose and remove unnecessary framing.", "保留目的，删去多余的铺垫。"],
  ["Use a shorter expression for the evidence or basis.", "用更短的措辞交代证据或依据。"],
  ["Use a shorter time reference.", "用更短的措辞表达时间。"],
  ["State the sequence directly.", "直接说明先后顺序。"],
  ["Remove a redundant modifier while retaining the strength of the claim.", "去掉多余修饰语，保留原论述的力度。"],
  ["The shorter phrase makes the same attribution.", "精简后的表达保留相同的归属。"],
  ["Use a direct description of the readability problem in a file.", "直接说明文件中影响阅读的问题。"],
  ["Describe how the items are arranged.", "具体说明各项内容的排列方式。"],
  ["Make the evidence the subject when reporting results.", "报告结果时，把证据作为句子的主语。"],
  ["Put the study and its purpose in a direct subject–verb sequence.", "让研究作主语，接上动词直接说明目的。"],
  ["Use an alternative construction while preserving the direction of change.", "调整句式，保留变化的方向。"],
  ["Vary the construction while retaining a qualified comparison.", "调整句式，保留比较中的限定条件。"],
  ["Rephrase the comparison and keep its original reference point.", "改写比较句，保留原来的比较基准。"],
  ["Define the abbreviation at first use if it has this meaning in your manuscript.", "若该缩写在文中指此含义，请在首次出现时解释。"],
  ["Spell out the document label on first use and retain its abbreviation.", "首次出现时写出文档名称的全称，并保留缩写。"],
  ["Define the technique when SEM refers to microscopy.", "如果 SEM 指显微技术，请写出技术全称。"],
  ["Word exposed the main body for this document. Additional text areas could not be read.", "Word 只提供了本文档的正文，其他文字区域暂时无法读取。"],
  ["Select text in the document first.", "请先在文档中选中文字。"],
  ["The document does not contain text.", "文档中没有文字。"],
  ["Remove a term from your personal dictionary before adding another.", "请先从个人词典中移除一项，再添加新词。"],
  ["The model is already reviewing this document.", "模型正在校对此文档。"],
  ["Enter a name and text for this snippet.", "请输入片段名称和内容。"],
  ["A snippet already uses this name.", "已有片段使用此名称。"],
  ["Remove a snippet before saving another.", "请先移除一个片段，再保存新的片段。"],
  ["Use at most five plain-text files, each no larger than 240 KB.", "最多选择 5 个纯文本文件，每个文件不得超过 240 KB。"],
  ["Choose UTF-8 plain-text files.", "请选择 UTF-8 编码的纯文本文件。"],
  ["Paste or upload a source to compare.", "请粘贴或上传要比对的来源。"],
  ["Use at least eight words in the passage and at least one source.", "选段和至少一个来源都需要包含至少八个词。"],
  ["Remove a source before adding another.", "请先移除一个来源，再添加新的来源。"],
  ["Select a passage in the document to match it against the research library.", "请在文档中选择一段文字，以在学术表达库中查找相关论文。"],
  ["Source metadata is unavailable. You can enter it manually.", "暂时无法获取来源信息，可手动填写。"],
  ["Select the entire sentence in Word to edit a passage this long.", "这段文字较长，请在 Word 中选中整句后编辑。"],
  ["Select up to 4,000 characters at a time.", "每次最多可选择 4,000 个字符。"],
  ["The selection changed. Select the text and run the tool again.", "选区已更改，请重新选中文字后再运行工具。"],
  ["The text or selection changed. Run the tool again before applying this change.", "文字或选区已更改，请重新运行工具后再应用建议。"],
  ["Word could not safely locate this phrase. Select it directly and run the tool again.", "Word 无法准确定位这个短语。请直接选中它后重试。"],
  ["Word could not safely locate this occurrence. Select it directly and run the tool again.", "Word 无法准确定位这一处文字。请直接选中它后重试。"],
  ["Select this passage in Word to review it directly.", "请在 Word 中选中这段文字后再校对。"],
  ["The replacement must keep the selected paragraph breaks.", "替换内容必须保留选区内原有的段落分隔。"],
  ["Word could not safely match the selected paragraph text. Edit one paragraph at a time.", "Word 无法准确匹配所选段落。请一次编辑一段。"],
  ["Word could not save the add-in data.", "Word 无法保存加载项数据。"],
  ["Select a passage with text or collapse the selection inside a sentence.", "请选中一段文字，或将光标放在句子内。"],
  ["Place the cursor in a sentence or select a passage.", "请将光标放在句子内，或选中一段文字。"],
  ["Could not complete the request.", "未能完成请求。"],
  ["Isogrammer could not complete this request.", "Isogrammer 未能完成此请求。"],
  ["The request is too large.", "请求内容过多。"],
  ["Enter valid writing preferences.", "请输入有效的写作偏好。"],
  ["Choose a writing tool.", "请选择写作工具。"],
  ["Choose an editing tool.", "请选择编辑工具。"],
  ["Choose an academic editing mode.", "请选择学术编辑模式。"],
  ["Choose an editing mode.", "请选择编辑模式。"],
  ["Include document text to use this writing tool.", "使用此工具时请提供文档文字。"],
  ["Add instructions for this writing tool.", "请填写写作要求。"],
  ["Choose 3, 4, or 5 alternatives.", "请选择 3、4 或 5 个候选。"],
  ["Select Chinese text to translate it into English.", "请选中要翻译成英语的中文文字。"],
  ["Choose Chinese or English text.", "请选择中文或英文文字。"],
  ["No reliable translation found. Try a shorter selection.", "译文未通过核对，请尝试选中更短的文字。"],
  ["Select English text to translate it into Chinese.", "请选中要翻译成中文的英文文字。"],
  ["Configure Ollama or OpenAI to use selection editing and translation.", "配置 Ollama 或 OpenAI 后即可编辑和翻译选区。"],
  ["Configure a local Ollama model or an OpenAI API key to enable model review.", "配置本地 Ollama 模型或 OpenAI API 密钥后即可使用模型校对。"],
  ["Configure Ollama or OpenAI to review sentences with a model.", "请配置 Ollama 或 OpenAI 以使用模型逐句校对。"],
  ["Configure a local Ollama model or OpenAI and restart Isogrammer.", "请配置本地 Ollama 模型或 OpenAI，然后重启 Isogrammer。"],
  ["Set OPENAI_API_KEY in .env and restart Isogrammer to use AI writing.", "请在 .env 中设置 OPENAI_API_KEY，然后重启 Isogrammer。"],
  ["Ollama could not complete the request. Check that the configured local model is available.", "Ollama 未能完成请求。请检查配置的本地模型是否可用。"],
  ["The model returned an incomplete result. Try a shorter selection.", "模型返回的结果不完整，请尝试更短的选区。"],
  ["OpenAI could not complete the request. Check the configured model and API billing.", "OpenAI 未能完成请求。请检查模型配置和 API 账单。"],
  ["OpenAI declined this request.", "OpenAI 拒绝了此请求。"],
  ["OpenAI did not return a complete result. Try a shorter passage.", "OpenAI 返回的结果不完整，请尝试更短的选段。"],
  ["The model returned an unreadable sentence review.", "模型返回的句子校对结果无法读取。"],
  ["The model could not verify the editing options. Try again.", "模型未能核验编辑候选，请重试。"],
  ["The writing model returned an unreadable result. Try again.", "模型返回的结果无法读取，请重试。"],
  ["The writing model did not return any options. Try again.", "模型没有返回候选，请重试。"],
  ["The monthly generation allowance is used up or currently reserved.", "本月的生成额度已用完或暂被占用。"],
  ["Enter an HTTP or HTTPS source URL.", "请输入以 HTTP 或 HTTPS 开头的来源地址。"],
  ["Enter a valid DOI or publication title.", "请输入有效的 DOI 或出版物标题。"],
  ["Crossref could not find this DOI. You can enter the source manually.", "Crossref 未找到此 DOI。可手动添加来源。"],
  ["Crossref could not look up this source.", "Crossref 未能查到此来源。"],
  ["Choose a citation style and provide between 1 and 100 sources.", "请选择引用格式，并提供 1 至 100 个来源。"],
  ["Choose a source to cite.", "请选择要引用的来源。"],
  ["LanguageTool could not check this text.", "LanguageTool 未能检查这段文字。"],
  ["LanguageTool returned an unreadable response.", "LanguageTool 返回的结果无法读取。"],
  ["Set COPYLEAKS_EMAIL and COPYLEAKS_API_KEY in .env to use cloud originality checks.", "请在 .env 中设置 COPYLEAKS_EMAIL 和 COPYLEAKS_API_KEY 以启用在线原创性检查。"],
  ["Copyleaks sign-in failed. Check the API credentials.", "Copyleaks 登录失败，请检查 API 凭据。"],
  ["Copyleaks did not return an access token.", "Copyleaks 没有返回访问令牌。"],
  ["The Copyleaks account has insufficient credits.", "Copyleaks 账户额度不足。"],
  ["Copyleaks rejected the scan. Check the text, service configuration, and available credits.", "Copyleaks 拒绝了扫描请求。请检查文字、服务配置和可用额度。"],
  ["Select at least 255 characters for AI text detection.", "AI 文本检测至少需要选中 255 个字符。"],
  ["Copyleaks did not return an AI classification.", "Copyleaks 没有返回 AI 文本分类结果。"],
  ["Set COPYLEAKS_WEBHOOK_ORIGIN to receive internet scan results.", "请设置 COPYLEAKS_WEBHOOK_ORIGIN 以接收网页查重结果。"],
  ["The scan could not be found.", "找不到这次扫描。"],
  ["Copyleaks could not complete the scan.", "Copyleaks 未能完成扫描。"],
  ["Could not reach Ollama. Try again.", "无法连接 Ollama，请重试。"],
  ["Could not reach OpenAI. Try again.", "无法连接 OpenAI，请重试。"],
  ["Could not reach Crossref. Try again.", "无法连接 Crossref，请重试。"],
  ["Could not reach LanguageTool. Try again.", "无法连接 LanguageTool，请重试。"],
  ["Could not reach Copyleaks. Try again.", "无法连接 Copyleaks，请重试。"],
]);

if (typeof document !== 'undefined') initializeLanguage();
