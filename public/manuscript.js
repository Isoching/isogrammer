import {words,localReview} from './analysis.js';
import {groupSentenceSuggestions} from './sentence-review.js';
import {applyChanges,manuscriptBatches,currentPassage} from './manuscript-engine.js';
import {wordDiff} from './review-diff.js';

const $=id=>document.getElementById(id);
const draft=$('draft'),meter=document.querySelector('progress');
const max=60000, historyStack=[];
let session,active,timer,composing=false,snapshot='',issues=[],visible=24;
const report=text=>{$('progress').textContent=text;};
const problem=e=>/[\u4e00-\u9fff]/.test(e.message)?e.message:'本次处理未完成。请检查助手连接和本机模型后重试。';

async function api(tool,data,signal,headers={}) {
  const link=session?.remoteSession;
  const res=await fetch('/api/'+tool,{method:data?'POST':'GET',signal,
    headers:{'X-Isogrammer':'1',...(link?{'X-Isogrammer-Link':link}:{}),
      ...(data?{'Content-Type':'application/json'}:{}),...headers},
    body:data?JSON.stringify(data):undefined});
  const result=await res.json();
  if(!res.ok)throw Error(result.error||'请求失败，请重试。');
  return result;
}

function controls(){
  const empty=!draft.value.trim(),invalid=empty||draft.value.length>max;
  $('review').disabled=!!active||!session||invalid;
  $('rewrite').disabled=!!active||!session?.ai||invalid;
  $('stop').hidden=!active;
  $('all').disabled=!!active||!issues.length;
  $('copy').disabled=empty;
  $('undo').disabled=!!active||!historyStack.length;
  $('summary').textContent=issues.length?'修改建议 · '+issues.length:'修改建议';
}
function measure(){
  $('count').textContent=words(draft.value).length.toLocaleString('en-GB')+' 词';
  $('length').textContent=draft.value.length.toLocaleString('en-GB')+' / 60,000 字符';
}
function stop(){
  clearTimeout(timer);
  active?.abort();
  active=undefined;
  meter.hidden=true;
}
function reset(){
  stop();
  snapshot=draft.value;
  issues=[];
  visible=24;
  $('suggestions').replaceChildren();
  measure();
  controls();
}
function change(edits){
  if(snapshot!==draft.value){ reset();return report('正文已变动，请重新润色。'); }
  try {
    const updated=applyChanges(snapshot,edits);
    if(updated.length>max)throw Error('采纳后超过 60,000 字符，请分段处理。');
    historyStack.push({before:snapshot,after:updated,issues});
    if(historyStack.length>15)historyStack.shift();
    const left=issues.filter(item=>!edits.includes(item));
    const pos=draft.scrollTop;
    draft.value=updated;
    draft.scrollTop=pos;
    reset();
    issues=left.map(item=>({...item,start:item.start+edits.reduce((n,e)=>n+(e.start<item.start?e.replacement.length-e.original.length:0),0)}));
    render();
    report('已采纳 '+edits.length+' 处。请核对术语、引文和结论，再复制正文。');
  } catch(e){report(problem(e));}
}
function button(label,fn,disabled=false){
  const node=document.createElement('button');
  node.textContent=label;
  node.onclick=fn;
  node.disabled=disabled;
  return node;
}
function render(){
  const list=$('suggestions');
  list.replaceChildren();
  controls();
  for(const item of issues.slice(0,visible)){
    const card=document.createElement('article');
    const diff=document.createElement('p'),reason=document.createElement('small');
    const show=()=>{
      diff.replaceChildren();
      for(const {kind,text} of wordDiff(item.original,item.replacement)){
        const node=document.createElement(kind==='delete'?'del':kind==='insert'?'ins':'span');
        node.textContent=text;
        diff.append(node);
      }
      reason.textContent=item.message;
    };
    if(item.choices?.length>1){
      const picker=document.createElement('select');
      picker.setAttribute('aria-label','改写版本');
      item.choices.forEach((choice,index)=>picker.add(new Option((index+1)+' · '+choice.strategy,index)));
      picker.value=String(item.choices.findIndex(c=>c.result===item.replacement));
      picker.onchange=()=>{
        const choice=item.choices[picker.value];
        item.replacement=choice.result;
        item.message=choice.reason;
        show();
      };
      card.append(picker);
    }
    show();
    card.append(diff,reason,button('采纳',()=>change([item]),!!active),
      button('定位',()=>{
        draft.focus();
        draft.setSelectionRange(item.start,item.start+item.original.length);
        draft.blur();
        draft.focus();
      }),button('忽略',()=>{issues=issues.filter(i=>i!==item);render();},!!active));
    list.append(card);
  }
  if(issues.length>visible)list.append(button('查看更多建议',()=>{visible+=24;render();}));
}
async function run(kind){
  reset();
  const body=snapshot;
  if(!session||!body.trim()||body.length>max)return report('请输入不超过 60,000 字符的英文正文。');
  const job=active=new AbortController();
  const fresh=()=>active===job && draft.value===body;
  const context=$('context').checked,mode=$('mode').value,dialect=$('dialect').value;
  controls();
  try{
    if(kind==='full'){
      const batches=manuscriptBatches(body,{context});
      const total=batches.reduce((sum,b)=>sum+b.count,0);
      if(!total)return report('没有可润色的正文，请检查是否只包含标题或参考文献。');
      meter.max=total;
      meter.value=0;
      meter.hidden=false;
      let done=0;
      for(const batch of batches){
        report('正在逐句检查 · '+done+' / '+total);
        const {text,offset}=batch;
        const result=session.ai?await api('sentence-review',{text,mode,section:'auto',context:batch.context,
          expectedProvider:'Ollama',preferences:{dialect}},job.signal):
          {issues:groupSentenceSuggestions(text,localReview(text)),reviewed:batch.count};
        if(!fresh())return;
        for(const edit of result.issues){
          if(text.slice(edit.start,edit.start+edit.original.length)===edit.original)
            issues.push({...edit,start:offset+edit.start});
        }
        done+=result.reviewed;
        meter.value=done;
        if(session.ai&&result.issues.length)render();
      }
      report((session.ai?'已润色':'离线基础检查')+' · '+done+' / '+total+' 句'+(done<total?'，部分句子未返回，请重试。':issues.length?'':'，暂无修改建议。'));
    }else{
      const live=kind==='live';
      const item=currentPassage(body,draft.selectionStart,draft.selectionEnd,context);
      if(!item||item.original.length>(live?1200:4000)||!/[a-z]{2}/i.test(item.original))
        return report(live?'停笔后检查当前英文句子。':'请选中 4,000 字符以内的英文，或把光标放在英文句子中。');
      report(live?'正在检查当前句…':'正在改写并核对原意…');
      const result=await api('desktop',{action:live?'polish':'rewrite',text:item.original,live,
        context:item.context,scene:mode==='general'?'general':'academic',style:mode==='concise'?'concise':'natural',dialect},job.signal);
      if(!fresh())return;
      if(result.result && result.result!==item.original)issues=[{...item,replacement:result.result,
        choices:result.alternatives,message:result.alternatives?.[0]?.reason||result.notes?.join(' · ')||'英文润色'}];
      report(!issues.length?'建议保留原句。':live?'当前句 · 请核对后采纳。':'改写完成，请核对原意。');
    }
  }catch(e){if(fresh())report(problem(e));}
  finally{
    if(active===job){
      stop();
      if(draft.value!==snapshot)reset();
      render();
    }
  }
}
function edited(){
  historyStack.length=0;
  reset();
  const live=$('live').checked;
  if(draft.value.length>max)return report('正文超过 60,000 字符，请分段处理。文字已完整保留。');
  report(live?'停笔后检查当前句。':'点击“润色全文”开始检查。');
  if(live&&!composing&&draft.value.trim()&&draft.selectionStart===draft.selectionEnd){
    const position=draft.selectionStart;
    timer=setTimeout(()=>{if(!document.hidden&&position===draft.selectionStart&&position===draft.selectionEnd)void run('live');},1300);
  }
}
draft.oncompositionstart=()=>{composing=true;stop();};
draft.oncompositionend=()=>{composing=false;edited();};
draft.oninput=edited;
$('review').onclick=()=>run('full');
$('rewrite').onclick=()=>run('rewrite');
$('stop').onclick=()=>{stop();render();report('已停止，保留已完成的建议。');};
$('all').onclick=()=>change(issues);
$('undo').onclick=()=>{
  const saved=historyStack.pop();
  if(!saved||draft.value!==saved.after)return edited();
  draft.value=saved.before;
  reset();
  issues=saved.issues;
  render();
  report('已撤销上次采纳。');
};
$('copy').onclick=async()=>{
  try{await navigator.clipboard.writeText(draft.value);report('已复制当前正文，未采纳的建议不会写入。');}
  catch{draft.focus();draft.select();report('请手动复制已选中的正文。');}
};
for(const key of ['context','mode','dialect'])$(key).onchange=()=>{reset();report('偏好已更新，请重新润色。');};
$('live').onchange=()=>{
  stop();render();
  report($('live').checked?'实时润色已开启，输入后停笔约 1.3 秒即可检查。':'实时润色已关闭。');
};
async function init(){
  const id=location.hash.slice(1);
  if(id)history.replaceState(null,'',location.pathname);
  try{
    const incoming=/^[a-f0-9]{48}$/.test(id)?await api('mac/selection',{ },null,{'X-Selection-Id':id}):null;
    if(incoming&&!draft.value)draft.value=incoming.text;
    session=await api('status');
    session.ai=session.academicProvider==='Ollama';
    const label=$('provider');
    label.dataset.state=session.remote?'remote':session.ai?'local':'offline';
    label.textContent=session.remote?'处理位置 · 已配对的 Windows 主机':session.ai?'本机 Ollama':'本机基础检查 · 未连接模型';
    $('context').checked=!session.remote;
    $('live').disabled=false;
    if(!session.ai)$('review').textContent='全文基础检查';
    reset();
    report(session.remote?'点击处理或开启实时润色后，文字将发送到已配对的 Windows 主机。':
      !session.ai?'可离线检查基础语法。完整润色和句子改写需要在设置中配置模型，完成后重新打开此页。':
      incoming?'已导入选中文字，点击“润色全文”开始。':'润色后可在此查看逐句对比，选择采纳或忽略。');
  }catch(e){$('provider').textContent='连接未完成';report(problem(e));}
}
void init();
