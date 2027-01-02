import {wordDiff} from '/review-diff.js';
const $=id=>document.getElementById(id);
const input=$('input'),output=$('output'),prefs=$('prefs');
const titles={translate:'译文',polish:'润色结果',rewrite:'改写结果',check:'纠错结果',suggest:'续写建议',draft:'草稿'};
const routes={local:'离线词典',main:'本机主模型',fast:'本机快速模型'};
const downloadLabels={full:$('full').textContent,quick:$('quick').textContent};
$('review-paper').addEventListener('click',async event=>{
  if(!input.value.trim()||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
  event.preventDefault();
  const target=window.open('about:blank','_blank');
  if(!target){$('note').textContent='请允许本机页面打开审阅窗口。';return;}
  target.opener=null;
  try{
    const {id}=await call('mac/manuscript',{text:input.value});
    target.location.replace(location.origin+'/manuscript.html#'+id);
  }catch(e){target.close();$('note').textContent=fail(e);}
});
let current,timer,available=false,remoteId;

async function call(endpoint,body,signal,extra={}) {
  if(endpoint==='desktop'&&remoteId)extra['X-Isogrammer-Link']=remoteId;
  const res=await fetch('/api/'+endpoint,{method:body?'POST':'GET',signal,
    headers:{'X-Isogrammer':'1',...(body?{'Content-Type':'application/json'}:{}),...extra},
    body:body?JSON.stringify(body):undefined});
  const data=await res.json();
  if (!res.ok) throw new Error(data.error||'请求未完成，请重试。');
  return data;
}
function fail(e) {
  return /[\u4e00-\u9fff]/.test(e.message)?e.message:'无法连接本机服务，请重新打开 Isogrammer 并检查 Ollama。';
}
function certificate(id) {
  $('certificate').textContent=id?'本机 localhost 证书 SHA-256 指纹为 '+id:'';
}
async function status() {
  clearTimeout(timer);
  try {
    const s=await call('mac/status');
    const peer=s.remote||{};
    const win=s.platform==='windows';
    $('os').textContent=win?'WINDOWS':'MAC';
    $('remote-settings').hidden=win;
    $('shortcut').textContent=win?'Ctrl ↵':'⌘ ↵';
    $('get-ollama').href='https://ollama.com/download/'+(win?'windows':'mac');
    $('install').hidden=!!s.online;
    if(win) {
      $('selection-info').textContent='选中文字后按 Alt + Q 翻译、Alt + W 润色，按 Alt + A 打开桌面助手。可在托盘菜单更改快捷键。';
      $('trust').textContent='证书仅用于此电脑上的 Word 和扩展。核对名称 localhost、组织 Isogrammer 和上方 SHA-256 指纹后，按需在当前用户中信任该证书。先确认 https://localhost:3000/help.html 没有证书警告，再打开 Word → 主页 → 加载项。';
      $('word').textContent='配置 Windows Word';
    }
    remoteId=peer.id;
    const problem=s.trial?.missing?.[0];
    $('trial-hint').textContent=peer.connected?'仅限本机，请先断开远程连接。':
      ({model:'需要匹配的 Qwen3 8B Q4_K_M。',adapter:'未安装化工试用权重，请按发布说明安装。普通润色不受影响。',
        server:'需要本机 llama-server 运行库。'})[problem]||
      '仅本机 · 英文单句，最多 800 字符。对照使用固定风格和保留术语。';
    $('trial-run').disabled=!!peer.connected;
    if(peer.connected && (selection?.model||!$('trial-cancel').hidden))reset();
    available=peer.connected||!!s.main;
    $('version').textContent=s.version;
    $('state').textContent=peer.connected?'已连接 Windows':s.main?'本机 · '+s.main:'离线词典模式';
    $('place').textContent=peer.connected?'Windows 主机处理':'在本机处理';
    $('remote-note').textContent=peer.stage||'在 Windows 电脑上启动 Isogrammer Remote，输入该窗口的配对码。';
    $('connect').hidden=$('pair-code').hidden=!!peer.connected;
    $('connect').disabled=$('pair-code').disabled=!!peer.connecting;
    $('disconnect').hidden=!peer.connected&&!peer.connecting;
    $('disconnect').textContent=peer.connecting?'取消连接':'断开连接';
    $('offline').hidden=!!peer.connected;
    $('state').classList.toggle('ready',available);
    $('setup').hidden=available;
    $('model').textContent=!s.online?'还未检测到 Ollama。':!s.main?'Ollama 已连接，请选择要下载的模型。':
      '已连接 '+s.main+(s.quick && s.quick!==s.main?'，快速翻译使用 '+s.quick:'');
    const t=s.task, running=t && !t.done && !t.error;
    $('cancel-download').hidden=$('bar').hidden=!running;
    $('bar').value=t?.percent||0;
    $('progress').textContent=!t?'':t.cancelled?'已取消，可重新下载。':t.error?'下载失败，请检查网络和剩余空间，重新点击可重试。':
      t.done?t.model+' 已下载。':t.model+' 正在下载，当前文件 '+t.percent+'%';
    for(const key of ['full','quick']){
      const target=s.targets?.[key];
      const installed=target && (key==='full'?s.main:s.quick)===target;
      $(key).textContent=installed?(key==='full'?'正在使用':'已安装'):downloadLabels[key];
      $(key).disabled=!s.online||!!running||!!installed;
    }
    if (running||peer.connecting||peer.connected||(!s.online&&prefs.open)) timer=setTimeout(status,peer.connected?15000:running||peer.connecting?1300:4000);
    certificate(s.fingerprint);
    $('word-service').textContent='Word 插件服务 '+s.version+' · '+(s.fingerprint?
      '已启动。若已完成首次配置，直接在 Word 打开 Isogrammer。':'未连接。请退出旧版助手并完成首次配置。');
    $('error').textContent='';
    return s;
  } catch (e) {
    $('state').textContent='请重新打开助手'; $('error').textContent=fail(e);
  }
}
function settings() { if(!prefs.open)prefs.showModal(); void status(); }
$('state').onclick=$('settings').onclick=$('configure').onclick=settings;
$('connect').onclick=async()=>{
  const code=$('pair-code').value;
  if(!/^[a-f0-9]{12}$/i.test(code.replace(/[\s-]/g,''))) {
    $('remote-note').textContent='请输入窗口中的 12 位配对码。';
    $('pair-code').focus();return;
  }
  $('connect').disabled=true;
  $('remote-note').textContent='正在连接…';
  clearTimeout(timer);timer=setTimeout(status,500);
  try {
    await call('mac/connect',{code});
    $('pair-code').value='';
    await status();
    if(!$('certificate').textContent)$('word-setup').open=true;
  } catch(e) {await status();$('remote-note').textContent=fail(e);}
};
$('disconnect').onclick=async()=>{
  try {await call('mac/disconnect',{});await status();}
  catch(e){$('remote-note').textContent=fail(e);}
};
$('close').onclick=()=>prefs.close();
$('refresh').onclick=status;
$('cancel-download').onclick=async()=>{
  try { await call('mac/cancel',{});await status(); }
  catch(e){$('error').textContent=fail(e);}
};
for (const key of ['quick','full','word','extension']) {
  $(key).onclick=async()=>{
    $(key).disabled=true;
    try {
      const data=await call('mac/'+key,{});
      if (data.fingerprint) certificate(data.fingerprint);
      await status();
    } catch(e) { $('error').textContent=fail(e); }
    finally { if(key==='word'||key==='extension'||$('error').textContent) $(key).disabled=false; }
  };
}
let selection, showDiff=false;
const academic=()=>$('scene').value==='academic';
function updateScene(){
  const active=academic();
  $('trial').hidden=!active;
  $('manuscript').hidden=$('minimal').hidden=!active;
  if(!active && $('style').value==='minimal')$('style').value='natural';
  document.querySelector('[data-action="polish"]').textContent=active?'学术润色':'润色';
}
function presentChoice(choice) {
  selection=choice;
  output.replaceChildren();
  if (showDiff) {
    for (const part of wordDiff(input.value,choice.result)) {
      const span=document.createElement(part.kind==='insert'?'ins':part.kind==='delete'?'del':'span');
      span.textContent=part.text;
      output.append(span);
    }
  } else output.textContent=choice.result;
  $('compare').textContent=showDiff?'查看净稿':'查看修改';
  $('compare').setAttribute('aria-pressed',String(showDiff));
  $('reason').textContent=choice.reason;
  $('trial-accept').hidden=!choice.model||!choice.change;
  $('copy').disabled=!!choice.model&&!choice.change;
  $('copy').textContent='复制净稿';
  $('note').textContent=choice.before+' → '+choice.after+' 词'+(showDiff?' · 删除线为删去内容，绿色为新增内容':'');
}
function showChoices(data,action) {
  $('variants').hidden=false;
  const section=Array.from($('section').options).find(opt=>opt.value===data.section);
  $('outTitle').textContent=titles[action]+(section?' · '+section.textContent:'');
  $('versions').replaceChildren();
  $('verify').hidden=!data.reviewScience;
  data.alternatives.forEach((choice,index)=>{
    const button=document.createElement('button');
    button.textContent=choice.model?choice.strategy:(index===0?'推荐':'版本 '+(index+1))+' · '+choice.strategy;
    button.setAttribute('aria-pressed',String(index===0));
    button.onclick=()=>{
      for(const item of $('versions').children)item.setAttribute('aria-pressed',String(item===button));
      presentChoice(choice);
    };
    $('versions').append(button);
  });
  presentChoice(data.alternatives[0]);
}
$('compare').onclick=()=>{if(selection){showDiff=!showDiff;presentChoice(selection);}};
let accepted;
function reset() {
  $('trial-cancel').hidden=$('trial-accept').hidden=true;
  $('trial-undo').hidden=!accepted||input.value!==accepted.after;
  selection=undefined;showDiff=false;
  $('variants').hidden=true;
  $('versions').replaceChildren();$('reason').textContent='';
  current?.abort(); current=null;
  $('copy').disabled=true; $('copy').textContent='复制结果';
  output.textContent='';output.classList.remove('bad');
  $('count').textContent=input.value.length+' / 4,000';
  $('outTitle').textContent='处理结果';
  $('note').textContent='翻译方向自动识别';
}
input.oninput=()=>{accepted=undefined;reset();};
$('trial-accept').onclick=()=>{
  if(!selection?.change||input.value!==selection.original)return;
  accepted={before:input.value,after:selection.result};
  input.value=accepted.after;reset();
  $('note').textContent='已采纳。继续编辑前可以还原。';
};
$('trial-undo').onclick=()=>{
  if(!accepted||input.value!==accepted.after)return;
  input.value=accepted.before;accepted=undefined;reset();
  $('note').textContent='已还原原文。';
};
$('trial-cancel').onclick=()=>{reset();$('note').textContent='已停止。原文未改动。';};
$('trial-run').onclick=async()=>{
  reset();
  const original=input.value, source=original.trim();
  if(!source){input.focus();return;}
  if(!academic()||remoteId)return;
  const job=current=new AbortController();
  $('trial-cancel').hidden=false;
  $('outTitle').textContent='本机微调对照';
  $('note').textContent='正在校验模型并生成两稿，首次加载需要一些时间…';
  try{
    const {candidates}=await call('chem-compare',{text:source,
      lockedTerms:$('locks').value.split(/[,，;；]/).map(s=>s.trim()).filter(Boolean)},job.signal);
    if(job!==current||input.value!==original)return;
    const why={format:'输出格式异常',language:'语言或改写幅度异常',locked:'保留术语有变化',term:'术语、符号或缩写有变化',
      number:'数值、单位或电荷有变化',claim:'限定条件或作者视角有变化',relation:'对象、方向或因果有变化',science:'科学含义需核对'};
    const alternatives=candidates.map(c=>({
      ...c,original,result:original.replace(source,()=>c.result),
      before:source.split(/\s+/).length,after:c.result.split(/\s+/).length,
      strategy:(c.model==='base'?'原模型':'微调版')+(c.change?'':c.reason?' · 已拦截':' · 未改'),
      reason:c.reason?(why[c.reason]||'需复核')+'，已保留原文。':!c.change?'此模型保留了原句。':'仅改写当前句子。常规学术润色仍可单独使用。'
    }));
    showChoices({alternatives,reviewScience:true},'polish');
    $('outTitle').textContent='Qwen3 8B · 单句对照';
    const best=alternatives[1].change?1:0;
    $('versions').children[best].click();
    if(alternatives[best].change)$('compare').click();
  }catch(e){
    if(job!==current)return;
    output.textContent=fail(e);output.classList.add('bad');
    $('note').textContent='原文未改动。可点「学术润色」使用常规模式。';
  }finally{if(job===current)$('trial-cancel').hidden=true;}
};
for (const key of ['scene','style','dialect','section']) $(key).onchange=()=>{updateScene();reset();};
$('locks').oninput=reset;
updateScene();
$('clear').onclick=()=>{accepted=undefined;input.value='';reset();input.focus();};
$('copy').onclick=async()=>{
  try { await navigator.clipboard.writeText(selection?.result??output.textContent);$('copy').textContent='已复制'; }
  catch {
    if(selection && showDiff){showDiff=false;presentChoice(selection);}
    $('note').textContent='请手动选择并复制结果。';
  }
};
async function run(action) {
  reset();
  if(!input.value.trim()){input.focus();return;}
  const job=current=new AbortController();
  $('outTitle').textContent=titles[action];
  output.textContent=remoteId?'正在 Windows 主机处理…':'正在本机处理…';
  $('note').textContent=action==='polish'&&academic()?'正在润色并核对原意…':'';
  try {
    const polish=['polish','rewrite'].includes(action)&&academic();
    const extra=polish?{section:$('section').value,lockedTerms:$('locks').value.split(/[,，;；]/).map(s=>s.trim()).filter(Boolean)}:{};
    const data=await call('desktop',{action,text:input.value,scene:$('scene').value,style:$('style').value,
      dialect:$('dialect').value,...extra},job.signal);
    if(job!==current)return;
    output.textContent=data.result||'没有发现需要修改的地方。';
    $('note').textContent=remoteId?'Windows 主机':action==='check'?(data.notes?.join(' · ')||'本机英文检查'):(routes[data.route]||'本机处理');
    if (action==='polish' && data.route==='local') $('note').textContent='基础润色';
    if (data.keep) $('note').textContent=action==='polish'?'建议保留原句。想换个说法可点「改写」。':'建议保留原文';
    if(data.alternatives?.length)showChoices(data,action);
    $('copy').disabled=!data.result;
  } catch(e) {
    if(job!==current)return;
    output.classList.add('bad');
    output.textContent=(!available && action!=='check' && /模型|Ollama|local model/i.test(e.message))?
      (action==='translate'?'词典未覆盖这段文字。':'此功能需要 AI 模型。')+'请点右上角的“设置”配置模型。':fail(e);
  }
}
document.querySelectorAll('button[data-action]').forEach(button=>button.onclick=()=>run(button.dataset.action));
input.onkeydown=e=>{if(!e.isComposing && (e.metaKey || e.ctrlKey) && e.key==='Enter'){e.preventDefault();void run('translate');}};
async function receiveSelection() {
  const id=location.hash.slice(1);
  if(!/^[a-f0-9]{48}$/.test(id))return;
  history.replaceState(null,'','/');
  try {
    const result=await call('mac/selection',{},null,{'X-Selection-Id':id});
    input.value=result.text;
    if(result.action){$('scene').value='academic';updateScene();}
    if(result.action==='library'){
      reset();
      openLibrary(true);
      return;
    }
    void run(result.action||'translate');
  } catch(e){output.textContent=fail(e);}
}
const library=$('library'),query=$('library-query'),kind=$('library-kind'),chapter=$('library-section');
const entries=$('library-entries'),notice=$('library-status');
const sections=new Map(Array.from($('section').options,o=>[o.value,o.textContent]));
sections.set('auto','全部章节');
for(const [value,name] of sections)chapter.add(new Option(name,value));
let lookup,searchPage,matching=false;

function libraryCard(item) {
  const card=document.createElement('article');
  const add=(tag,text,parent=card)=>{
    const node=document.createElement(tag);
    node.textContent=text;
    parent.append(node);
    return node;
  };
  const term=item.kind==='term';
  add('small',term?'术语  ·  '+item.group:'句式  ·  '+sections.get(item.group));
  add('h3',item.heading);
  add('strong',[item.zh,...(item.aliases??[])].join(' · '));
  add('p',item.note);
  const example=add('p','');
  example.className='example';
  for(const part of item.example.split(/(\[[^\]]+\])/g)){
    if(part.startsWith('['))add('mark',part,example);
    else example.append(part);
  }
  const row=add('div','');
  row.className='buttons';
  const action=(title,fn)=>{
    const b=add('button',title,row);
    b.className='link';
    b.onclick=fn;
  };
  const copy=async text=>{
    try{await navigator.clipboard.writeText(text);notice.textContent='已复制到剪贴板。';}
    catch{notice.textContent='无法访问剪贴板，请选中文字手动复制。';}
  };
  if(term)action('复制术语',()=>copy(item.heading));
  if(item.surface)action('保留原词',()=>{
    const locks=$('locks');
    const words=new Set(locks.value.split(/[,，;；]/).map(s=>s.trim()).filter(Boolean));
    words.add(item.surface);
    const value=[...words].join(', ');
    if(words.size>12||value.length>locks.maxLength||item.surface.length>80){
      notice.textContent='最多保留 12 个术语，每个不超过 80 个字符。';return;
    }
    if(!input.value.includes(item.surface)){notice.textContent='原文已更新，请重新匹配。';return;}
    locks.value=value;
    $('scene').value='academic';updateScene();reset();
    notice.textContent='已加入学术润色的保留术语列表 · '+item.surface;
  });
  action(term?'复制例句':'复制句式',()=>copy(item.example));
  return card;
}

async function loadLibrary(params,offset=0){
  lookup?.abort();
  const job=lookup=new AbortController();
  matching=Object.hasOwn(params,'passage');
  $('library-match').setAttribute('aria-pressed',String(matching));
  entries.replaceChildren();
  $('library-pages').hidden=true;
  notice.textContent='正在查询本机词库…';
  try{
    if(remoteId)throw new Error('使用本机词库前，请断开远程连接。');
    const data=await call('academic-corpus',{...params,offset,localOnly:true},job.signal);
    if(job!==lookup)return;
    $('library-counts').textContent='本机检索 · '+data.counts.terms+' 个术语 · '+data.counts.patterns+' 个句式 · 方括号内为待填写内容';
    let results;
    if(matching){
      // Keep both terminology and writing suggestions visible above the fold.
      results=[];
      for(let i=0;i<Math.max(data.terms.length,data.patterns.length);i++){
        if(data.terms[i])results.push(data.terms[i]);
        if(data.patterns[i])results.push(data.patterns[i]);
      }
      notice.textContent=results.length?'原文匹配 · 展示 '+data.terms.length+' 个术语、'+data.patterns.length+' 个相关句式':'未匹配到术语，可用关键词搜索。';
    }else{
      searchPage={params,offset};
      results=data.entries;
      notice.textContent=data.total?'第 '+(offset+1)+'–'+(offset+results.length)+' 条，共 '+data.total+' 条':'没有找到匹配项，请尝试其他关键词或章节。';
      $('library-pages').hidden=data.total<=12;
      $('library-prev').disabled=!offset;
      $('library-next').disabled=offset+results.length>=data.total;
    }
    entries.append(...results.map(libraryCard));
    entries.scrollTop=0;
  }catch(e){
    if(job===lookup&&!job.signal.aborted)notice.textContent=fail(e);
  }
}
function searchLibrary(){
  return loadLibrary({query:query.value.trim(),kind:kind.value,section:chapter.value});
}
function matchLibrary(){
  if(!input.value.trim()){
    notice.textContent='请先关闭词库，在写作助手的原文框粘贴英文段落，再点击“从原文匹配”。';
    return;
  }
  query.value='';
  return loadLibrary({passage:input.value,section:chapter.value});
}
function openLibrary(fromSelection=false){
  if(location.hash==='#library'){
    history.replaceState(null,'','/');
    $('scene').value='academic';updateScene();
    void status();
  }
  chapter.value=academic()?$('section').value:'auto';
  if(!library.open)library.showModal();
  query.focus();
  if(fromSelection===true)void matchLibrary();
  else void searchLibrary();
}
$('library-search').onsubmit=event=>{event.preventDefault();void searchLibrary();};
kind.onchange=searchLibrary;
chapter.onchange=()=>matching?matchLibrary():searchLibrary();
$('library-match').onclick=matchLibrary;
for(const b of $('library-topics').children){
  if(b.tagName==='BUTTON')b.onclick=()=>{query.value=b.textContent;void searchLibrary();};
}
$('library-prev').onclick=()=>loadLibrary(searchPage.params,searchPage.offset-12);
$('library-next').onclick=()=>loadLibrary(searchPage.params,searchPage.offset+12);
$('library-close').onclick=()=>library.close();
library.onclose=()=>{lookup?.abort();entries.replaceChildren();};
$('open-library').onclick=()=>openLibrary();

function openWordSetup(){
  history.replaceState(null,'','/');
  $('word-setup').open=true;
  settings();
  $('word-setup').scrollIntoView({block:'start'});
}
window.addEventListener('hashchange',()=>location.hash==='#library'?openLibrary():location.hash==='#word'?openWordSetup():receiveSelection());
window.addEventListener('focus',status);
if(location.hash==='#word')openWordSetup();
else if(location.hash==='#library')openLibrary();
else if(location.hash==='#document')location.replace('/manuscript.html');
else if(location.hash==='#setup'){history.replaceState(null,'','/');settings();}
else {
  const startAcademic=location.hash==='#academic';
  if(startAcademic){
    history.replaceState(null,'','/');
    $('scene').value='academic'; updateScene(); input.focus();
  }
  const home=!location.hash && !location.search && !input.value && $('scene').value==='general';
  void status().then(s=>{
    if (location.hash) return receiveSelection();
    if(startAcademic && s && !remoteId && (!s.main || s.main!==s.targets?.full) && !input.value && !prefs.open) return settings();
    if (!home || !s || s.platform!=='mac' || available || input.value || prefs.open) return;
    try {
      if (localStorage.getItem('isogrammer-model-setup-seen'))return;
      localStorage.setItem('isogrammer-model-setup-seen','1');
    } catch { /* The settings dialog can still be dismissed in private windows. */ }
    settings();
  });
}
