(() => {
  if (globalThis.isogrammerStop) { globalThis.isogrammerStop(); return false; }
  const editor=globalThis.isogrammerEditor;
  const abort = new AbortController();
  const on = (node, name, fn) => node.addEventListener(name, fn, { capture: true, signal: abort.signal });
  const host = document.createElement('div');
  const root = host.attachShadow({ mode: 'closed' });
  const css = new CSSStyleSheet();
  css.replaceSync(
    ':host{all:initial!important;position:fixed!important;bottom:18px!important;right:18px!important;z-index:2147483647!important}' +
    'section{box-sizing:border-box;width:min(384px,94vw);max-height:92vh;overflow:auto;border:1px solid #ded6f4;border-radius:15px;background:white;color:#27233c;padding:14px;font:13px/1.5 system-ui;box-shadow:0 10px 40px #3020592b}' +
    'div{display:flex;flex-wrap:wrap;align-items:center;gap:7px;margin:8px 0}strong{flex:1;font-size:15px}button,select{cursor:pointer;border:0;border-radius:7px;color:#493197;background:#f1edfb;font:600 12px/1.5 system-ui;padding:6px 8px}' +
    'button:hover{background:#e4dafc}button.main{background:#5434aa;color:white}button:disabled{opacity:.5;cursor:default}' +
    'p{margin:6px 0;font-size:12px;color:#5c576e}article{padding:9px;max-height:28vh;overflow:auto;overflow-wrap:anywhere;white-space:pre-wrap;background:#f7f6fd;border-radius:7px;font-size:15px}' +
    '[role=status]{min-height:18px} .tip{font-size:11px;color:#756d84} .actions{margin-bottom:0} [hidden]{display:none}label{display:flex;gap:3px;align-items:center;font-size:12px}');
  root.adoptedStyleSheets = [css];
  function make(parent, tag, text) {
    const el = document.createElement(tag);
    el.textContent = text || '';
    parent.append(el);
    return el;
  }
  function button(parent, name, fn, main = false) {
    const btn = make(parent, 'button', name);
    btn.type = 'button';
    if (main) btn.className = 'main';
    btn.addEventListener('mousedown', e => e.preventDefault());
    btn.addEventListener('click', e => { if (e.isTrusted) fn(); });
    return btn;
  }
  const panel = make(root, 'section');
  panel.ariaLabel='Isogrammer 写作助手';
  const head = make(panel, 'div');
  make(head, 'strong', 'Isogrammer');
  const scene = make(head, 'select');
  scene.ariaLabel = '写作场景';
  for (const [key, title] of Object.entries({ general:'日常', email:'邮件', teams:'工作沟通', chat:'聊天', slides:'幻灯片', academic:'论文' })) {
    make(scene, 'option', title).value = key;
  }
  scene.value = /^(?:outlook|mail)\./.test(location.hostname) ? 'email' : /^teams\./.test(location.hostname) ? 'teams' : 'general';
  const style=make(head,'select');
  style.ariaLabel='润色风格';
  for(const [key,label] of Object.entries({natural:'自然',minimal:'轻度',concise:'简洁',polite:'礼貌'})) make(style,'option',label).value=key;
  button(head, '×', () => stop()).ariaLabel = '关闭助手';
  const choices = make(panel, 'div');
  const check = (title, enabled) => {
    const label = make(choices, 'label'), box = make(label, 'input');
    box.type = 'checkbox'; box.checked = enabled; label.append(title);
    label.addEventListener('mousedown',e=>e.preventDefault());
    return box;
  };
  const auto=check('划词即译',false), live=check('实时纠错',false);
  const polish=check('实时润色',false), nearby=check('上下文',false);
  nearby.title='英文润色和改写时附带前后各最多 500 个字符，仅限当前编辑框';
  const row=make(panel,'div');
  const controls=[];
  for(const [action,title] of Object.entries({translate:'翻译',polish:'润色',rewrite:'改写',check:'纠错',suggest:'续写'})){
    controls.push(button(row,title,()=>{
      const mode=action==='translate'||action==='suggest'?'selection':'sentence';
      run(action,editor.capture(focused(),mode));
    },action==='polish'));
  }
  controls.push(button(row,'润色全文',prepareFull));
  const tip=make(panel,'p','选中文本，或将光标放在句内。开启上下文时，润色与改写可读取前后各 500 字符。划词即译、实时建议和全文润色仅限本机。手动单次操作可交给已配对的 Windows 主机。');
  tip.className='tip';
  const status=make(panel,'p','本页已启用 · 不自动替换或发送消息');
  status.setAttribute('role','status');
  const out=make(panel,'article');
  const confirm=make(panel,'div');
  button(confirm,'确认处理',()=>{
    if(!pending||!sameText(pending,'full'))return reset('编辑框已变化，请重新选择。');
    run('polish',pending,{full:true});
  },true);
  button(confirm,'取消',()=>reset('已取消。'));
  const cancel=button(panel,'停止处理',()=>reset('已停止。'));
  const actions=make(panel,'div');
  actions.className='actions';
  const original=button(actions,'查看原文',()=>{
    if(!current)return;
    showingSource=!showingSource;
    out.textContent=showingSource?current.text:answer;
    original.textContent=showingSource?'查看建议':'查看原文';
    copy.disabled=showingSource;
    replace.disabled=showingSource||!canApply();
  });
  const copy=button(actions,'复制建议',async()=>{
    const seq=sequence;
    try{await navigator.clipboard.writeText(answer);if(seq===sequence)status.textContent='已复制建议';}
    catch{if(seq===sequence)status.textContent='网页未允许复制，请手动选择上方结果复制。';}
  });
  const replace=button(actions,'确认替换',apply,true);
  let timer,sequence=0,current,pending,answer='',working=false,showingSource=false,applying=false;
  let previous=document.activeElement;
  const focused=()=>document.activeElement===host?previous:document.activeElement;
  function sameText(saved,mode){
    if(focused()!==saved.el)return false;
    const now=editor.capture(saved.el,mode);
    return now && saved.text===now.text && saved.value===now.value && saved.from===now.from && saved.to===now.to;
  }
  function canApply(){return current?.el===focused()&&editor.unchanged(current);}
  function reset(message=''){
    clearTimeout(timer);
    if(working)chrome.runtime.sendMessage({action:'cancel'}).catch(()=>{});
    working=false;sequence++;
    showingSource=false;current=pending=null;answer='';
    actions.hidden=out.hidden=confirm.hidden=cancel.hidden=true;
    for(const control of controls)control.disabled=false;
    out.textContent='';
    status.textContent=message;
  }
  function stop(){
    reset();abort.abort();host.remove();
    delete globalThis.isogrammerStop;
    delete globalThis.isogrammerEditor;
    chrome.runtime.sendMessage({action:'cancel'}).catch(()=>{});
  }
  function prepareFull(){
    reset();
    const target=editor.capture(focused(),'full');
    if(!target){status.textContent='请聚焦可编辑正文。仅处理 60,000 字符内的单个编辑框，含敏感内容、引用或嵌入对象时请改用选区。';return;}
    pending=target;
    confirm.hidden=out.hidden=false;
    out.textContent=target.text;
    status.textContent='即将润色当前编辑框的 '+target.text.length+' 个字符。请核对以下原文，确认后才会处理。';
  }
  function apply(){
    if(!canApply())return reset('原文或光标已变化，请重新选择。');
    let ok=false;
    applying=true;
    try{ok=editor.apply(current,answer);}catch{/* Keep the suggestion for manual copying. */}
    finally{applying=false;}
    if(ok)return reset('已替换，请检查原文。');
    replace.disabled=true;
    status.textContent='编辑器未接受安全替换，请核对内容后手动粘贴。';
  }
  async function run(action,target,{full=false,passive=false}={}){
    reset();
    if(!target){status.textContent='请选择 4,000 字符以内的普通文字，或将光标放在英文句内。';return;}
    const chunks=full?editor.parts(target.text):[{text:target.text,from:0,to:target.text.length}];
    if(!chunks.length){status.textContent='无法安全拆分，请按段选择正文。';return;}
    const ticket=sequence;
    working=true;cancel.hidden=false;
    for(const control of controls)control.disabled=true;
    let cursor=0,result='',response;
    try{
      for(const [index,part] of chunks.entries()){
        if(ticket!==sequence)return;
        status.textContent=full?'正在润色全文 · '+(index+1)+' / '+chunks.length:'正在处理…';
        const payload={action,text:part.text,scene:scene.value,style:style.value,localOnly:full||passive};
        if(passive&&action==='polish')payload.live=true;
        if(nearby.checked&&target.value!=null&&(action==='polish'||action==='rewrite')){
          const context=editor.context(target.value,target.from+part.from,target.from+part.to);
          if(context)payload.context=context;
        }
        response=await chrome.runtime.sendMessage(payload);
        if(ticket!==sequence)return;
        if(!response||response.error)return reset(response?.error||'无法连接本机助手，请确认已启动。');
        if((full||passive)&&!sameText(target,full?'full':action==='translate'?'selection':'live'))return reset('原文或光标已变化，已停止。');
        if(typeof response.result!=='string'&&!response.keep)return reset('助手未能返回完整结果，请重试。');
        result+=target.text.slice(cursor,part.from)+(response.result?.trim()?response.result:part.text);
        cursor=part.to;
      }
      result+=target.text.slice(cursor);
      if(result===target.text)return reset(action==='check'?'未发现明显英文错误':'建议保留原文');
      working=false;cancel.hidden=true;
      for(const control of controls)control.disabled=false;
      answer=result;current=target;
      out.textContent=result;out.hidden=actions.hidden=false;
      original.textContent='查看原文';copy.disabled=false;
      if(action==='suggest')current.writable=false;
      replace.disabled=!canApply();
      replace.textContent=full?'确认替换全文':'确认替换';
      status.textContent=full?'全文润色完成，请核对后采纳。':response.notes?.slice(0,2).join(' · ')||'请核对建议后采纳。';
      if(replace.disabled&&action!=='suggest')status.textContent+=' 暂不支持直接替换，请复制建议。';
    }catch{if(ticket===sequence)reset('请重新启用扩展并确认本机服务正在运行。');}
  }
  function selectionChanged(){
    if(applying||document.activeElement===host||!auto.checked||pending||document.hidden)return;
    const el=focused();
    if(el?.isContentEditable && document.getSelection()?.isCollapsed)return;
    const item=editor.capture(focused(),'selection');
    if(!item)return;
    reset();
    timer=setTimeout(()=>{
      if(sameText(item,'selection'))run('translate',item,{passive:true});
    },260);
  }
  on(document,'selectionchange',selectionChanged);
  on(document,'select',selectionChanged);
  on(document,'focusin',e=>{
    if(e.target===host||applying)return;
    if(previous!==e.target)reset('已切换输入位置。');
    previous=e.target;
  });
  function typing(e){
    if(e.target===host||applying||!e.isTrusted)return;
    reset();
    if(e.isComposing||document.hidden||!live.checked&&!polish.checked)return;
    const active=focused();
    if(active!==e.target||!active)return;
    const stillHere=editor.caret(active);
    if(!stillHere)return;
    timer=setTimeout(()=>{
      if(active!==focused()||document.hidden||!stillHere())return;
      const target=editor.capture(active,'live');
      if(!target||!/[a-z]{3}/i.test(target.text)||/\p{Script=Han}/u.test(target.text))return;
      run(polish.checked?'polish':'check',target,{passive:true});
    },polish.checked?1250:750);
  }
  on(document,'input',typing);
  on(document,'compositionstart',e=>{if(e.target!==host)reset();});
  on(document,'compositionend',typing);
  on(document,'visibilitychange',()=>{if(document.hidden)reset('请选择文字。');});
  for(const item of [auto,live,polish,nearby,scene,style])on(item,'change',()=>{
    if(item===live&&live.checked)polish.checked=false;
    if(item===polish&&polish.checked)live.checked=false;
    reset('设置仅本页有效。'+(polish.checked?'停笔后将处理英文当前句。':''));
  });
  globalThis.isogrammerStop=stop;
  reset('本页已启用 · 不自动替换或发送消息');
  document.documentElement.append(host);
  return true;
})();
