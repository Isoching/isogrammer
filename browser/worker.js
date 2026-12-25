// Access is granted to one tab by a click or the extension shortcut.
const jobs = new Map();
chrome.action.onClicked.addListener(async tab => {
  if (!tab.id) return;
  // Built-in PDF viewers do not expose the usual page selection. Open an
  // empty, local reader. Never forward the file name or source URL.
  if (/\.pdf(?:$|[?#])/i.test(tab.url || '') || /\.pdf$/i.test(tab.title || '')) {
    await chrome.tabs.create({url: 'https://localhost:3000/pdf'});
    return;
  }
  try {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['editor.js','toolbar.js'] });
    await chrome.action.setBadgeText({ tabId: tab.id, text: result ? 'ON' : '' });
    await chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: '#5434AA' });
  } catch {
    await chrome.action.setBadgeText({ tabId: tab.id, text: '!' }).catch(() => {});
  }
});
chrome.runtime.onMessage.addListener((data, sender, reply) => {
  const tab = sender.tab?.id;
  if (tab == null || sender.id !== chrome.runtime.id || sender.frameId !== 0) return;
  jobs.get(tab)?.abort();
  if (data?.action === 'cancel') { reply({}); return; }
  if (!['translate', 'polish', 'rewrite', 'check', 'suggest'].includes(data?.action) ||
      typeof data.text !== 'string' || !data.text.trim() || data.text.length > 4000) return;
  const editing = data.action === 'polish' || data.action === 'rewrite';
  const payload = { action: data.action, text: data.text };
  if (['general','email','teams','chat','slides','academic'].includes(data.scene)) payload.scene = data.scene;
  if (['minimal','natural','concise','polite'].includes(data.style)) payload.style = data.style;
  if (data.live === true && data.action === 'polish') payload.live = true;
  // Only a single explicit click can opt into the paired host. Older tabs
  // without this flag, live requests and every full-text chunk stay local.
  if (data.localOnly !== false || payload.live) payload.localOnly = true;
  if (editing && data.context) {
    const {before,after}=data.context;
    payload.context = {};
    if(typeof before === 'string') payload.context.before=before.slice(-500);
    if(typeof after === 'string') payload.context.after=after.slice(0,500);
  }
  const job = new AbortController();
  jobs.set(tab, job);
  fetch('https://localhost:3000/api/desktop', {
    method: 'POST', credentials: 'omit', redirect: 'error', signal: job.signal,
    headers: { 'Content-Type': 'application/json', 'X-Isogrammer': '1' },
    body: JSON.stringify(payload)
  }).then(async response => {
    if (payload.localOnly && response.status === 409) {
      reply({error:'划词即译、实时建议和全文润色仅限本机。请断开远程连接，或手动选择一段文字处理。'});
      return;
    }
    const answer = await response.json();
    reply(response.ok ? answer : { error: answer.error || '请检查本机服务' });
  }).catch(() => reply({ error: '无法连接本机服务，请启动 Isogrammer Desktop。' }))
    .finally(() => { if (jobs.get(tab) === job) jobs.delete(tab); });
  return true;
});
chrome.tabs.onRemoved.addListener(id => { jobs.get(id)?.abort(); jobs.delete(id); });
chrome.tabs.onUpdated.addListener((id, changes) => {
  if (changes.status === 'loading') {
    jobs.get(id)?.abort();
    chrome.action.setBadgeText({ tabId: id, text: '' }).catch(() => {});
  }
});
