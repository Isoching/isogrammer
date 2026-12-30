import {words} from './analysis.js';
import {applyChanges,manuscriptBatches,currentPassage} from './manuscript-engine.js';
import {wordDiff,remainingSuggestions} from './review-diff.js';
import {localEdits,refereeNotes,combineReviews,markSegments,rebaseQuestions,preservesReviewTerms} from './referee.js';

const $=id=>document.getElementById(id);
const draft=$('draft'),ink=$('ink'),meter=document.querySelector('progress'),list=$('suggestions');
const max=60000, historyStack=[];
let session,active,timer,composing=false,snapshot='',issues=[],visible=24;
let selected,segments=[],filtered=[],page=[],local=[],model=[],notes=[],dismissed=new Set(),flash,resumeFrom;
const report=text=>{$('progress').textContent=text;};
const problem=e=>/[\u4e00-\u9fff]/.test(e.message)?e.message:'本次处理未完成。请检查助手连接和本机模型后重试。';
const key=i=>JSON.stringify([i.start,i.rule,i.original]);
const valid=()=>draft.value.length<=max&&!!draft.value.trim();
const academic=()=>$('mode').value==='academic';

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

function stop(){
  clearTimeout(timer);
  active?.abort();
  active=undefined;
  meter.hidden=true;
}
function controls(){
  const edits=issues.filter(i=>!i.note).length;
  $('review').disabled=!!active||!valid();
  $('rewrite').disabled=!!active||!session?.ai||!valid();
  $('stop').hidden=!active;
  $('all').disabled=!edits||$('filter').value==='note';
  $('all').textContent=edits?'采纳全部改稿 · '+edits:'采纳全部改稿';
  $('copy').disabled=!draft.value.trim();
  $('undo').disabled=!historyStack.length;
  $('sample').hidden=!!draft.value;
  $('summary').textContent=issues.length?'审阅意见 · '+issues.length:'审阅意见';
  $('previous').disabled=$('next').disabled=!filtered.length;
  $('position').textContent=(filtered.indexOf(selected)+1)+' / '+filtered.length;
  $('filter').options[1].textContent='可修改 · '+edits;
  $('filter').options[2].textContent='待核实 · '+(issues.length-edits);
}
function measure(){
  $('count').textContent=words(draft.value).length.toLocaleString('en-GB')+' 词';
  $('length').textContent=draft.value.length.toLocaleString('en-GB')+' / 60,000 字符';
}
function reset(){
  stop();
  snapshot=draft.value;
  issues=[];filtered=[];page=[];local=[];model=[];notes=[];segments=[];
  dismissed.clear();selected=flash=resumeFrom=undefined;
  visible=24;
  ink.replaceChildren();list.replaceChildren();
  measure(); controls();
}
function scan(){
  if(!valid()||snapshot!==draft.value)return;
  local=localEdits(snapshot,academic(),$('dialect').value);
  notes=academic()?refereeNotes(snapshot):[];
  render();
}

function syncScroll(){
  ink.scrollTop=draft.scrollTop;
  ink.scrollLeft=draft.scrollLeft;
}
draft.addEventListener('scroll',syncScroll);
function align(){
  ink.style.width=draft.clientWidth+'px';
  syncScroll();
}
new ResizeObserver(align).observe(draft);
function paint(){
  const layers=flash?[...filtered,flash]:filtered;
  segments=markSegments(layers,flash||selected);
  const fragment=document.createDocumentFragment();
  let cursor=0;
  for(const span of segments){
    fragment.append(snapshot.slice(cursor,span.start));
    const mark=document.createElement('mark');
    mark.classList.toggle('note',!!span.item.note);
    mark.classList.toggle('focused',span.item===selected);
    mark.classList.toggle('applied',span.item===flash);
    mark.textContent=snapshot.slice(span.start,span.end);
    fragment.append(mark);span.mark=mark;
    cursor=span.end;
  }
  fragment.append(snapshot.slice(cursor)+(snapshot.endsWith('\n')?'\u200b':''));
  ink.replaceChildren(fragment);align();
}
function locate(item,moveEditor=true){
  if(!item||snapshot!==draft.value)return;
  flash=undefined;
  selected=item;
  const index=filtered.indexOf(item);
  if(index<0)return;
  if(index>=visible){visible=index+1;render();}
  else {paint();controls();}
  page.forEach((card,i)=>card.classList.toggle('selected',i===index));
  const card=page[index];
  if(card){
    const box=card.getBoundingClientRect(), viewport=list.getBoundingClientRect();
    if(box.top<viewport.top||box.bottom>viewport.bottom)list.scrollTop+=box.top-viewport.top-8;
  }
  if(moveEditor)reveal(item);
  else if(window.innerWidth<=810)card?.scrollIntoView({block:'nearest'});
}
function reveal(item){
  const span=segments.find(s=>s.item===item);
  if(!span)return;
  draft.focus({preventScroll:true});
  draft.setSelectionRange(span.start,span.end);
  draft.scrollTop=Math.max(0,span.mark.offsetTop-draft.clientHeight*.36);
  syncScroll();
  if(window.innerWidth<=810)draft.scrollIntoView({block:'nearest'});
}
draft.addEventListener('click',()=>{
  if(draft.selectionStart!==draft.selectionEnd)return;
  const pos=draft.selectionStart;
  const hit=segments.find(s=>s.start<=pos&&pos<s.end)??segments.find(s=>s.end===pos);
  if(hit && hit.item!==flash)locate(hit.item,false);
});
function move(step){
  if(!filtered.length)return;
  const at=filtered.indexOf(selected);
  if(at<0&&resumeFrom!==undefined){
    const next=step>0?filtered.find(i=>i.start>=resumeFrom):filtered.findLast(i=>i.start<resumeFrom);
    return locate(next??(step>0?filtered[0]:filtered.at(-1)));
  }
  locate(filtered[at<0?(step>0?0:filtered.length-1):(at+step+filtered.length)%filtered.length]);
}
$('previous').onclick=()=>move(-1);
$('next').onclick=()=>move(1);
$('filter').onchange=()=>{selected=flash=undefined;visible=24;list.scrollTop=0;render();};
function change(edits){
  if(snapshot!==draft.value){reset();return report('正文已变动，请重新审阅。');}
  if(!edits.length||edits.some(i=>i.note||!issues.includes(i)))return;
  try{
    const updated=applyChanges(snapshot,edits);
    if(updated.length>max)throw Error('采纳后超过 60,000 字符，请分段处理。');
    const cancelled=!!active;
    stop();
    historyStack.push({before:snapshot,after:updated,issues,first:edits[0]});
    if(historyStack.length>15)historyStack.shift();
    const top=draft.scrollTop;
    const old=issues,first=edits[0];
    draft.value=updated;
    reset();
    draft.scrollTop=top;
    if(edits.length===1)model=remainingSuggestions(old.filter(i=>!i.note),first,first.replacement,updated);
    notes=academic()?refereeNotes(updated):[];
    const questions=old.filter(i=>i.note&&i.source!=='Local');
    notes.push(...rebaseQuestions(questions,edits,updated));
    resumeFrom=first.start;
    flash={start:first.start,original:first.replacement,replacement:first.original};
    render();reveal(flash);
    const applied=flash;
    setTimeout(()=>{if(flash===applied){flash=undefined;paint();}},1800);
    report('已采纳 '+edits.length+' 处，绿色标出修改位置。'+(cancelled?'正文已变化，本轮审阅已停止。':'')+'可撤销。');
  }catch(e){report(problem(e));}
}
function button(label,fn,disabled=false){
  const node=document.createElement('button');
  node.textContent=label;
  node.onclick=event=>{event.stopPropagation();fn();};
  node.disabled=disabled;
  return node;
}
const categories={Spelling:'拼写',Grammar:'语法',Punctuation:'标点',Clarity:'精简',Fluency:'流畅度','Sentence polish':'学术表达'};
function render(){
  const scroll=list.scrollTop;
  issues=combineReviews(snapshot,local,model,notes).filter(i=>!dismissed.has(key(i)));
  const filter=$('filter').value;
  filtered=issues.filter(i=>filter==='all'||!!i.note===(filter==='note'));
  if(!filtered.includes(selected))selected=undefined;
  controls();paint();
  list.replaceChildren();page=[];
  const starts=[0];
  for(const m of snapshot.matchAll(/\n/g))starts.push(m.index+1);
  let line=0;
  for(const item of filtered.slice(0,visible)){
    while(starts[line+1]<=item.start)line++;
    const card=document.createElement('article');
    card.classList.toggle('selected',item===selected);
    card.classList.toggle('note',!!item.note);
    card.onclick=()=>locate(item);
    const meta=document.createElement('div'),badge=document.createElement('span'),where=document.createElement('span');
    meta.className='meta';badge.className='badge';
    badge.textContent=item.note?'待核实 · '+item.title:categories[item.category]||'英文润色';
    where.textContent='第 '+(line+1)+' 行 · '+(item.combined?'本地与模型':item.source==='Ollama'?'模型':'本地');
    meta.append(badge,where);card.append(meta);
    const diff=document.createElement('p'),reason=document.createElement('small');
    const show=()=>{
      diff.replaceChildren();
      if(item.note)diff.textContent=item.original;
      else for(const {kind,text} of wordDiff(item.original,item.replacement)){
        const node=document.createElement(kind==='delete'?'del':kind==='insert'?'ins':'span');
        node.textContent=text;diff.append(node);
      }
      reason.textContent=item.message;
    };
    if(item.choices?.length>1){
      const picker=document.createElement('select');
      picker.setAttribute('aria-label','改写版本');
      item.choices.forEach((choice,index)=>picker.add(new Option((index+1)+' · '+choice.strategy,index)));
      picker.value=String(item.choices.findIndex(c=>c.result===item.replacement));
      picker.onclick=e=>e.stopPropagation();
      picker.onchange=()=>{
        const choice=item.choices[picker.value];
        item.replacement=choice.result;item.message=choice.reason;
        show();paint();
      };
      card.append(picker);
    }
    show();card.append(diff,reason);
    if(!item.note){
      const accept=button('一键修改',()=>change([item]));
      accept.className='primary';card.append(accept);
    }
    card.append(button('定位',()=>locate(item)),button('忽略',()=>{dismissed.add(key(item));render();}));
    list.append(card);page.push(card);
  }
  if(filtered.length>visible)list.append(button('查看更多意见',()=>{visible+=24;render();}));
  if(!filtered.length){
    const empty=document.createElement('p');
    empty.className='review-empty';
    empty.textContent=!snapshot?'输入正文后，这里会显示原句、修改理由和需要核实的证据。':active?'正在核对正文…':issues.length?'当前筛选下没有意见。':'暂无标记。仍请核对实验记录和结论。';
    list.append(empty);
  }
  list.scrollTop=scroll;
}
async function run(kind,priority){
  if(!valid())return report('请输入不超过 60,000 字符的英文正文。');
  const rewrite=kind==='rewrite';
  if(kind==='full'||snapshot!==draft.value){reset();scan();}
  stop();
  if(!session?.ai)return report('已完成本地检查。连接 Ollama 可继续逐句润色。');
  const body=snapshot,job=active=new AbortController();
  const fresh=()=>active===job && draft.value===body;
  const context=$('context').checked,mode=$('mode').value,dialect=$('dialect').value;
  controls();
  try{
    if(!rewrite){
      if(kind==='live')priority=currentPassage(body,priority,priority,false)?.start??priority;
      let batches=manuscriptBatches(body,{context,priority,size:6,limit:1500});
      if(kind==='live')batches=batches.filter(b=>priority>=b.offset&&priority<=b.offset+b.text.length).slice(0,1);
      const total=batches.reduce((sum,b)=>sum+b.count,0);
      if(!total)return report('已检查正文。标题和参考文献不参与模型润色。');
      meter.max=total;meter.value=0;meter.hidden=false;
      let done=0;
      for(const batch of batches){
        report('正在核对措辞和证据 · '+done+' / '+total+' 句');
        const {text,offset}=batch;
        const result=await api('sentence-review',{text,mode,section:'auto',context:batch.context,reviewer:academic(),
          expectedProvider:'Ollama',preferences:{dialect}},job.signal);
        if(!fresh())return;
        const anchored=i=>Number.isSafeInteger(i.start)&&i.start>=0&&i.original&&text.slice(i.start,i.start+i.original.length)===i.original;
        for(const i of result.issues??[])if(anchored(i)){
          const start=offset+i.start;
          if(i.source==='Local'&&local.some(edit=>edit.start===start))continue;
          model.push({...i,start});
        }
        for(const i of result.notes??[])if(anchored(i)&&i.note)notes.push({...i,start:offset+i.start});
        done+=result.reviewed;meter.value=done;
        if(result.issues?.length||result.notes?.length)render();
      }
      report((kind==='live'?'当前句已审阅':'已审阅正文')+' · '+done+' / '+total+' 句'+(done<total?'，部分句子未返回，请重试。':''));
    }else{
      const item=currentPassage(body,draft.selectionStart,draft.selectionEnd,context);
      if(!item||item.original.length>4000||!/[a-z]{2}/i.test(item.original))
        return report('请选中 4,000 字符以内的英文，或把光标放在英文句子中。');
      report('正在改写并核对原意…');
      const result=await api('desktop',{action:'rewrite',text:item.original,context:item.context,
        scene:mode==='general'?'general':'academic',style:mode==='concise'?'concise':'natural',dialect},job.signal);
      if(!fresh())return;
      if(result.result && result.result!==item.original){
        if(academic()&&!preservesReviewTerms(item.original,result.result))
          return report('改写会改变需要核实的科学表述，已保留原句。');
        const choices=result.alternatives?.filter(c=>!academic()||preservesReviewTerms(item.original,c.result));
        model=model.filter(i=>i.start>=item.start+item.original.length||i.start+i.original.length<=item.start);
        selected={...item,replacement:result.result,rule:'rewrite',source:'Ollama',
          choices,message:choices?.find(c=>c.result===result.result)?.reason||result.notes?.join(' · ')||'英文润色'};
        dismissed.delete(key(selected));model.push(selected);
        $('filter').value='all';render();locate(selected);
        report('改写完成，请核对原意。');
      }else report('建议保留原句。');
    }
  }catch(e){if(fresh())report(problem(e)+' 已完成的本地检查仍可使用。');}
  finally{
    if(active===job){stop();render();}
  }
}
function edited(event){
  historyStack.length=0;
  reset();
  if(composing)return;
  if(draft.value.length>max)return report('正文超过 60,000 字符，请分段处理。文字已完整保留。');
  if(!valid()){render();return report('粘贴论文或点击“试用示例”。');}
  const body=snapshot,position=draft.selectionStart;
  const full=!event||event.inputType==='insertFromPaste'||event.inputType==='insertFromDrop'||(event.data?.length??0)>40;
  report('正在检查正文…');
  timer=setTimeout(()=>{
    if(snapshot!==body||draft.value!==body||composing)return;
    scan();
    if(!$('live').checked||!session?.ai)return report('已完成本地检查。'+(session?.remote?'点击全文润色将正文发送到已配对主机。':''));
    report('已完成本地检查，正在准备逐句润色。');
    timer=setTimeout(()=>{
      if(body===draft.value&&!composing&&document.visibilityState!=='hidden')void run(full?'auto':'live',full?undefined:position);
    },1100);
  },260);
}
draft.oncompositionstart=()=>{composing=true;stop();};
draft.oncompositionend=()=>{composing=false;edited({});};
draft.oninput=edited;
$('sample').onclick=()=>{
  if(draft.value)return;
  draft.value='Methods\nThe samples was prepared with 5 mmol of NaCl. We conducted a measurement of viscosity in order to assess the effect of temperature.\n\nResults\nConversion increased by 30%. The mean flux was 12.4 ± 0.8 L m⁻² h⁻¹.\n\nDiscussion\nThese results conclusively prove that the catalyst is superior.';
  edited();
};
$('review').onclick=()=>run('full');
$('rewrite').onclick=()=>run('rewrite');
$('stop').onclick=()=>{stop();render();report('已停止，保留已完成的意见。');};
$('all').onclick=()=>change(issues.filter(i=>!i.note));
$('undo').onclick=()=>{
  const saved=historyStack.pop();
  if(!saved||draft.value!==saved.after)return edited();
  draft.value=saved.before;
  reset();
  model=saved.issues.filter(i=>!i.note);notes=saved.issues.filter(i=>i.note);
  $('filter').value='all';render();locate(saved.first);
  report('已撤销上次采纳。');
};
$('copy').onclick=async()=>{
  try{await navigator.clipboard.writeText(draft.value);report('已复制正文，未采纳的建议和审稿提示不会写入。');}
  catch{draft.focus();draft.select();report('请手动复制已选中的正文。');}
};
for(const id of ['context','mode','dialect'])$(id).onchange=()=>{reset();scan();report('偏好已更新，点击全文润色重新审阅。');};
$('live').onchange=()=>{
  stop();
  if(snapshot!==draft.value)reset();
  if(!issues.length)scan();
  render();
  report($('live').checked?'粘贴后自动逐句审阅，停笔后检查当前句。':'仅自动标记本地问题。');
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
    label.textContent=session.remote?'已配对的 Windows 主机':session.ai?'本机 · '+(session.localModel||'Ollama'):'本机基础检查 · 未连接模型';
    $('context').checked=!session.remote;
    $('live').checked=!!session.ai&&!session.remote;
    $('live').disabled=!session.ai;
    if(!session.ai)$('review').textContent='全文基础检查';
    if(draft.value)edited();
    else{
      reset();render();
      report(session.remote?'点击处理或开启自动审阅后，文字会发送到已配对的 Windows 主机。':
        !session.ai?'可离线标记问题。设置模型后请重新打开此页。':'停笔后自动检查。点击标记可查看意见。');
    }
  }catch(e){
    $('provider').textContent='本机基础检查';
    reset();scan();report(problem(e));
  }
}
void init();
