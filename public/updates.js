import { $, api, label, setCopy } from './ui.js';

const pollMs = 10000;
const resumeKey = 'isogrammer-update-tab';

export function initUpdates({ busy, activeTab, switchPanel }) {
  const version = document.querySelector('meta[name="isogrammer-version"]').content;
  const revision = document.querySelector('meta[name="isogrammer-revision"]').content;
  const banner = $('update-banner');
  const apply = $('apply-update');
  const check = $('check-update');
  const status = $('update-status');
  const message = $('update-message');
  const confirm = $('confirm-update');
  const current = label('Up to date on this computer.', '已是本机最新版本。');
  const later = label('Update deferred. Check again to show it.', '已推迟更新。点击检查更新可重新显示。');
  const offline = label('Local service unavailable. Try again shortly.', '暂时连不上本机服务，请稍后重试。');
  let deferred;
  let offered;
  let waiting;
  let updating = false;
  setCopy($('current-version'), 'Isogrammer ' + version + ' · ' + revision.slice(0, 6));
  setCopy(status, label('Checks this computer while the pane is open.', '侧栏打开时会自动检查本机更新。'));

  // Only carry the tab name across the reload. Never persist unsaved text.
  try {
    const panel = sessionStorage.getItem(resumeKey);
    sessionStorage.removeItem(resumeKey);
    if (panel && $('tab-' + panel)?.dataset.panel === panel) switchPanel(panel);
  } catch { /* The default tab works without session storage. */ }

  function notice(copy) {
    message.hidden = !copy;
    setCopy(message, copy || '');
  }

  function fetchVersion() {
    if (!waiting) waiting = api('version', undefined, 3500).then(info => {
      if (!/^[0-9a-f]{16}$/.test(info?.revision) || typeof info.version !== 'string') throw new Error();
      return info;
    }).finally(() => { waiting = undefined; });
    return waiting;
  }

  function render(info, manual) {
    const changed = info.revision !== revision;
    if (manual) deferred = undefined;
    if (info.revision !== offered) notice();
    offered = info.revision;
    banner.hidden = !changed || deferred === offered;
    if (!changed) {
      setCopy(status, current);
      return;
    }
    const release = info.version === version ? label('A new fix is ready', '有新的修复可用') :
      label('Isogrammer ' + info.version + ' is ready', 'Isogrammer ' + info.version + ' 可用');
    setCopy($('update-title'), release);
    setCopy(status, deferred === offered ? later :
      label('Update available. Save or close Settings, then update at the top of the pane.',
        '发现更新。保存或关闭设置后，在侧栏顶部点击“更新侧栏”。'));
  }

  async function checkVersion(manual = false) {
    if (updating || (!manual && (document.hidden || waiting))) return;
    if (manual) {
      check.disabled = true;
      setCopy(status, label('Checking…', '正在检查…'));
    }
    try {
      const latest = await fetchVersion();
      if (!updating) render(latest, manual);
    } catch {
      if (manual || $('settings-dialog').open) setCopy(status, offline);
    } finally {
      if (manual) check.disabled = false;
    }
  }

  function blocked() {
    if (!busy() && !document.querySelector('[aria-busy="true"]')) return false;
    notice(label('Wait for the current task to finish, then try again.', '请等当前任务完成后再更新。'));
    return true;
  }

  async function reload() {
    if (updating || blocked()) return;
    updating = true;
    apply.disabled = $('defer-update').disabled = true;
    notice(label('Checking the local service…', '正在确认本机服务可用…'));
    try {
      const latest = await fetchVersion();
      if (latest.revision !== offered) {
        render(latest, true);
        return;
      }
      if (blocked()) return;
      try { sessionStorage.setItem(resumeKey, activeTab()); } catch { /* Optional. */ }
      window.location.reload();
    } catch {
      notice(offline);
    } finally {
      updating = false;
      apply.disabled = $('defer-update').disabled = false;
    }
  }

  check.addEventListener('click', () => void checkVersion(true));
  $('defer-update').addEventListener('click', () => {
    deferred = offered;
    banner.hidden = true;
    setCopy(status, later);
  });
  apply.addEventListener('click', () => {
    if (blocked()) return;
    const pending = [...$('tool-panels').querySelectorAll('textarea, input[type="text"], input:not([type])')]
      .some(field => field.value !== field.defaultValue);
    if (pending || !$('compose-result').hidden || !$('rewrite-result').hidden || !$('selection-result').hidden) {
      confirm.showModal();
    } else void reload();
  });
  $('cancel-update').addEventListener('click', () => confirm.close());
  $('reload-pane').addEventListener('click', () => { confirm.close(); void reload(); });
  const poll = () => void checkVersion();
  const timer = setInterval(poll, pollMs);
  document.addEventListener('visibilitychange', poll);
  window.addEventListener('pagehide', () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', poll);
  }, { once: true });
  poll();
}
