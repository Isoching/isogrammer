const $=id=>document.getElementById(id);
const input=$('input'), output=$('output');
const titles={translate:'译文',polish:'润色结果',check:'纠错结果',suggest:'续写建议',draft:'草稿'};
const routes={local:'离线词典',main:'主模型',fast:'快速模型'};
let current;
function display(connected,message='') {
  $('pairing').hidden=connected;
  $('editor').hidden=$('tools').hidden=!connected;
  $('error').textContent=message;
  $('connect').disabled=false;
  if(!connected)$('code').focus();
}
async function call(name,data,signal) {
  const res=await fetch('/api/'+name,{headers:{'X-Isogrammer':'1',...(data?{'Content-Type':'application/json'}:{})},
    method:data?'POST':'GET',body:data?JSON.stringify(data):undefined,signal,redirect:'error'});
  const value=await res.json();
  if(res.status===401) display(false,name==='remote'?'':'配对已过期，请重新连接。');
  if(!res.ok) throw Error(value.error||'请求失败，请重试。');
  return value;
}
const message=e=>/[\u4e00-\u9fff]/.test(e.message)?e.message:'连接中断，请确认 Windows 主机保持运行，并重新打开当前私有链接。';
async function refresh() {
  try {
    const state=await call('remote');
    display(true);
    $('state').textContent=state.model?'Windows 模型已配置':'仅基础功能';
    $('state').classList.toggle('ready',state.model);
    $('version').textContent=state.version;
  } catch(e) {
    if($('editor').hidden) display(false,e.message.includes('首页重新配对')?'':message(e));
    else $('state').textContent='连接中断，点击重试';
  }
}
$('state').onclick=refresh;
$('pair').onsubmit=async e=>{
  e.preventDefault();
  $('connect').disabled=true;
  $('error').textContent='正在配对…';
  try {
    await call('pair',{code:$('code').value});
    $('code').value='';
    await refresh();
    if(!$('editor').hidden)input.focus();
  } catch(e){display(false,message(e));}
};
function reset() {
  current?.abort();current=null;
  output.textContent='';output.classList.remove('bad');
  $('copy').disabled=true;$('copy').textContent='复制结果';
  $('count').textContent=input.value.length+' / 4,000';
  $('note').textContent='翻译方向自动识别';
}
input.oninput=reset;
for(const key of ['scene','style','dialect']) $(key).onchange=reset;
$('clear').onclick=()=>{input.value='';reset();input.focus();};
$('exit').onclick=async()=>{
  input.value='';reset();
  try {await call('logout',{});display(false,'已断开连接。');}
  catch {display(false,'主机无响应，请关闭此窗口并在 Windows 端停止远程服务。');}
};
$('copy').onclick=async()=>{
  try {await navigator.clipboard.writeText(output.textContent);$('copy').textContent='已复制';}
  catch {$('note').textContent='请手动选择并复制结果。';}
};
async function run(action) {
  reset();
  if(!input.value.trim()){input.focus();return;}
  const job=current=new AbortController();
  $('outTitle').textContent=titles[action];
  output.textContent='正在 Windows 主机处理…';$('note').textContent='';
  try {
    const data=await call('desktop',{action,text:input.value,scene:$('scene').value,
      style:$('style').value,dialect:$('dialect').value},job.signal);
    if(current!==job)return;
    output.textContent=data.result||'没有发现需要修改的地方。';
    $('note').textContent=action==='check'?(data.notes?.join(' · ')||'英文检查'):(routes[data.route]||'Windows 主机');
    $('copy').disabled=!data.result;
  } catch(e) {
    if(current!==job)return;
    output.classList.add('bad');output.textContent=message(e);
  }
}
document.querySelectorAll('button[data-action]').forEach(button=>button.onclick=()=>run(button.dataset.action));
input.onkeydown=e=>{if(!e.isComposing&&(e.metaKey||e.ctrlKey)&&e.key==='Enter'){e.preventDefault();void run('translate');}};
void refresh();
