import { getDocument, GlobalWorkerOptions, TextLayer, PasswordResponses } from '/pdf-lib/pdf.mjs';
import { pdfLookup } from './pdf-text.js';
import { recognizeCrop, releaseOCR } from './pdf-ocr.js';

GlobalWorkerOptions.workerSrc = '/pdf-lib/pdf.worker.mjs';
const $ = id => document.getElementById(id);
const reader = $('reader'), pages = $('pages'), card = $('card'), auto = $('auto');
let remote = document.documentElement.hasAttribute('data-remote');
const link = remote ? Promise.resolve() : fetch('/api/status',{headers:{'X-Isogrammer':'1'}})
  .then(res=>res.ok?res.json():{}).then(state=>{
    if(!state.remoteSession)return;
    remote=true;
    document.querySelector('.privacy').textContent='PDF 和 OCR 留在 Mac，词典未命中的选区会交给 Windows 翻译。';
    return state.remoteSession;
  }).catch(()=>undefined);
const clamp = (n,min,max) => Math.min(max,Math.max(min,n));
let job, doc, firstSize, observer, pageNo = 1, scale = 1, fitWidth = true, frames = [];
let hintTimer, selectTimer, request, anchor, selected, lastRange, crop, dragging = false;
const cache = new Map();
let dialect = 'en-US';
try {
  auto.checked = localStorage.getItem('isogrammer-pdf-instant') !== 'false';
  if (JSON.parse(localStorage.getItem('isogrammer-profile-v1'))?.dialect === 'en-GB') dialect = 'en-GB';
} catch { /* Use defaults if storage is unavailable. */ }

function hint(message = '', duration = 0) {
  clearTimeout(hintTimer);
  $('hint').hidden = !message;
  $('hint').textContent = message;
  if (duration) hintTimer = setTimeout(() => hint(), duration);
}

function dismiss() {
  clearTimeout(selectTimer);
  request?.abort();
  request = selected = lastRange = undefined;
  card.hidden = true;
  $('result').textContent = $('source').textContent = '';
}

function position() {
  if (card.hidden || !anchor) return;
  const gap = 10;
  const { offsetHeight:h, offsetWidth:w } = card;
  const above = anchor.top - h - gap, below = anchor.bottom + gap;
  const beside = anchor.right + w + 2*gap <= innerWidth ? anchor.right + gap :
    anchor.left >= w + 2*gap ? anchor.left-w-gap : null;
  const y = beside !== null ? anchor.top : above >= reader.getBoundingClientRect().top ? above : below;
  card.style.top = clamp(y, gap, innerHeight - h - gap) + 'px';
  card.style.left = clamp(beside ?? anchor.left, gap, innerWidth - w - gap) + 'px';
}

function show(value, badge = '', kind = 'done') {
  $('badge').textContent = badge;
  $('result').dataset.state = kind;
  $('result').textContent = value;
  $('copy').hidden = kind !== 'done';
  $('copy').textContent = '复制译文';
  $('translate').hidden = kind !== 'manual' && kind !== 'retry';
  $('translate').textContent = kind === 'retry' ? '重新翻译' : '翻译';
  card.hidden = false;
  position();
}

async function translate(force) {
  if (!selected) return;
  const { text, mode, local, error } = selected;
  $('direction').textContent = !mode ? '中英互译' : mode === 'en-zh' ? '英译中' : '中译英';
  $('source').textContent = text.slice(0,400) + (text.length>400 ? '…' : '');
  if (error) return show(error, '', 'error');
  if (!auto.checked && !force) return show('', '', 'manual');
  if (local) return show(local, '离线词典');
  if (cache.has(text)) return show(cache.get(text), '已缓存');
  show(remote ? '正在 Windows 主机翻译…' : '正在本机翻译…', '', 'loading');
  request?.abort();
  const controller = request = new AbortController();
  try {
    const remoteSession=await link;
    if(request!==controller)return;
    const response = await fetch('/api/desktop', {
      method: 'POST', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(190000)]),
      headers: { 'Content-Type':'application/json', 'X-Isogrammer':'1',...(remoteSession?{'X-Isogrammer-Link':remoteSession}:{}) },
      body: JSON.stringify({ action:'translate', scene:'pdf', text, dialect })
    });
    const answer = await response.json();
    if (request !== controller) return;
    if (!response.ok || !answer.result) {
      return show(/[\u4e00-\u9fff]/.test(answer.error) ? answer.error : '翻译没有完成，请检查模型。', '', 'retry');
    }
    cache.set(text,answer.result);
    if (cache.size>128) cache.delete(cache.keys().next().value);
    show(answer.result,answer.route === 'fast' ? '快速模型' : answer.route === 'local' ? '离线词典' : '主模型');
  } catch {
    if (request === controller) show(remote ? '远程连接已失效或请求超时，请检查主机并重新配对。' : '本机服务暂时不可用或请求超时。', '', 'retry');
  }
}

// TextLayer marks line breaks with <br>. Range.toString() alone discards them.
function readRange(range) {
  const part = range.cloneContents();
  for (const node of part.querySelectorAll('br')) node.replaceWith('\n');
  for (const node of part.querySelectorAll('.textLayer')) node.append('\n');
  return part.textContent;
}
function onSelection() {
  if (dragging || crop || reader.hidden) return;
  const sel = window.getSelection();
  if (!sel.rangeCount || sel.isCollapsed || !pages.contains(sel.anchorNode) || !pages.contains(sel.focusNode)) return;
  const range = sel.getRangeAt(0);
  if (lastRange && lastRange.compareBoundaryPoints(Range.START_TO_START,range) === 0 &&
    lastRange.compareBoundaryPoints(Range.END_TO_END,range) === 0) return;
  const text = readRange(range);
  if (!text.trim()) return;
  const bounds = range.getBoundingClientRect();
  dismiss();
  lastRange = range.cloneRange();
  anchor = bounds;
  selected = pdfLookup(text, dialect);
  hint();
  void translate(false);
}
function queueSelection(delay) {
  clearTimeout(selectTimer);
  selectTimer = setTimeout(onSelection,delay);
}
document.addEventListener('selectionchange', () => {
  if (dragging || crop || reader.hidden) return;
  const sel = window.getSelection();
  if (!pages.contains(sel.anchorNode) || !pages.contains(sel.focusNode)) return;
  if (lastRange && (sel.isCollapsed || lastRange.compareBoundaryPoints(Range.START_TO_START, sel.getRangeAt(0)) !== 0 ||
    lastRange.compareBoundaryPoints(Range.END_TO_END, sel.getRangeAt(0)) !== 0)) dismiss();
  if (!sel.isCollapsed) queueSelection(100);
});
$('translate').onclick = () => translate(true);
$('dismiss').onclick = dismiss;
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('result').textContent); $('copy').textContent='已复制'; }
  catch { hint('复制失败，请选择译文后手动复制。',3000); }
};
auto.onchange = () => {
  try { localStorage.setItem('isogrammer-pdf-instant',String(auto.checked)); } catch { /* Current tab only. */ }
  dismiss();
};

function setPage(n) {
  pageNo = clamp(n,1,frames.length);
  if (document.activeElement !== $('page')) $('page').value = pageNo;
  $('prev').disabled = pageNo === 1;
  $('next').disabled = pageNo === frames.length;
}
function go(n) {
  if (!frames.length) return;
  dismiss(); setPage(n);
  reader.scrollTop = frames[pageNo-1].el.offsetTop - pages.offsetTop - 14;
}
function size(frame, box) {
  frame.el.style.width = Math.round(box.width) + 'px';
  frame.el.style.height = Math.round(box.height) + 'px';
}
function dispose(frame) {
  frame.live = false;
  frame.render?.cancel();
  frame.layer?.cancel();
  frame.render = frame.layer = frame.viewport = undefined;
  frame.page?.cleanup();
  frame.page = undefined;
  frame.el.replaceChildren();
}
function resetPages() {
  observer?.disconnect();
  for (const frame of frames) dispose(frame);
  frames = [];
  pages.replaceChildren();
}

async function render(frame) {
  if (frame.live) return;
  frame.live = true;
  const documentAtStart = doc;
  const generation = frame.generation = Symbol();
  const active = () => frame.live && frame.generation === generation && doc === documentAtStart;
  try {
    const page = await doc.getPage(frame.number);
    if (!active()) return;
    frame.page = page;
    const viewport = frame.viewport = page.getViewport({scale});
    size(frame,viewport);
    const canvas = document.createElement('canvas');
    const factor = Math.min(devicePixelRatio || 1, Math.sqrt(6000000/(viewport.width*viewport.height)),
      8192/Math.max(viewport.width,viewport.height));
    canvas.width = Math.ceil(viewport.width * factor);
    canvas.height = Math.ceil(viewport.height * factor);
    const layer = document.createElement('div');
    layer.className='textLayer';
    layer.style.setProperty('--total-scale-factor',String(viewport.scale * page.userUnit));
    frame.el.replaceChildren(canvas,layer);
    frame.render = page.render({ canvasContext:canvas.getContext('2d'), viewport, transform:[factor,0,0,factor,0,0] });
    frame.layer = new TextLayer({ textContentSource:page.streamTextContent(), container:layer, viewport });
    await Promise.all([frame.render.promise, frame.layer.render()]);
    if (!active()) return;
    delete frame.el.dataset.note;
    frame.empty = !layer.textContent.trim();
    if (frame.empty && pageNo===frame.number && !crop) hint('这页没有可选文字，请用上方的“框选翻译”。',4500);
  } catch {
    if (active()) frame.el.dataset.note = '本页未能完整显示，请重试或使用框选翻译。';
  }
}

function layout() {
  if (!doc) return;
  dismiss(); endCrop();
  resetPages();
  const width = reader.clientWidth-30;
  scale = fitWidth ? Math.min(1.65, width / firstSize.width) : clamp(scale,0.25,4);
  $('fit').textContent = Math.round(scale*100)+'%';
  $('minus').disabled = scale <= 0.25;
  $('plus').disabled = scale >= 4;
  const fragment = document.createDocumentFragment();
  observer = new IntersectionObserver(entries => {
    for (const {target,isIntersecting} of entries) {
      const frame = frames[Number(target.dataset.page)-1];
      if (frame?.el !== target) continue;
      if (isIntersecting) void render(frame);
      else if (frame.live && !target.contains(window.getSelection()?.anchorNode)) dispose(frame);
    }
  }, {root:reader, rootMargin:'450px 0px'});
  for (let i=1;i<=doc.numPages;i++) {
    const el=document.createElement('section');
    el.className='sheet';
    el.dataset.page=i;
    el.dataset.note='正在载入第 '+i+' 页…';
    el.setAttribute('aria-label','第 '+i+' 页');
    const frame={el,number:i};
    frames.push(frame);
    size(frame,{width:firstSize.width*scale,height:firstSize.height*scale});
    fragment.append(el); observer.observe(el);
  }
  pages.append(fragment);
  $('count').textContent='/ '+frames.length;
  go(pageNo);
}

let scrollFrame, resizeTimer;
reader.onscroll = () => {
  if (!card.hidden) dismiss();
  if (scrollFrame) return;
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame=0;
    if (!frames.length) return;
    const mid=reader.getBoundingClientRect().top+reader.clientHeight*0.42;
    let start=0, end=frames.length-1;
    while (start<end) {
      const i=Math.floor((start+end)/2);
      if (frames[i].el.getBoundingClientRect().bottom<mid) start=i+1;
      else end=i;
    }
    if (pageNo!==start+1) {
      setPage(start+1);
      if (frames[start].empty && !crop) hint('本页可使用“框选翻译”。',3300);
    }
  });
};
window.addEventListener('resize',() => {
  clearTimeout(resizeTimer);
  resizeTimer=setTimeout(() => { if (fitWidth) layout(); else position(); },160);
});
$('page').onchange=() => { go(Number.parseInt($('page').value,10)||pageNo); $('page').value=pageNo; };
$('page').onkeydown=e=>{ if (e.key==='Enter') $('page').blur(); };
$('prev').onclick=()=>go(pageNo-1);
$('next').onclick=()=>go(pageNo+1);
$('minus').onclick=()=>{ fitWidth=false; scale/=1.2; layout(); };
$('plus').onclick=()=>{ fitWidth=false; scale*=1.2; layout(); };
$('fit').onclick=()=>{ fitWidth=true; layout(); };

function endCrop() {
  crop=undefined;
  $('box')?.remove();
  $('scan').setAttribute('aria-pressed','false');
  reader.classList.remove('cropping');
  hint();
}
$('scan').onclick=()=>{
  if (crop) return endCrop();
  dismiss(); window.getSelection().removeAllRanges();
  crop={};
  $('scan').setAttribute('aria-pressed','true');
  reader.classList.add('cropping');
  hint('在一页内拖框选取文字，按 Esc 取消。');
};
function areaAt(event) {
  const r=crop.rect;
  const x=clamp(event.clientX-r.left,0,r.width), y=clamp(event.clientY-r.top,0,r.height);
  return { x:Math.min(x,crop.x), y:Math.min(y,crop.y), width:Math.abs(x-crop.x), height:Math.abs(y-crop.y) };
}
pages.onpointerdown=e=>{
  if (e.button!==0) return;
  dismiss();
  if (!crop) { dragging=true; return; }
  const sheet=e.target.closest('.sheet');
  if (!sheet) return;
  const frame=frames[Number(sheet.dataset.page)-1];
  if (!frame?.page || !frame.viewport) return;
  e.preventDefault();
  const rect=sheet.getBoundingClientRect();
  const box=document.createElement('div');
  box.id='box'; sheet.append(box);
  crop={box,frame,rect,x:e.clientX-rect.left,y:e.clientY-rect.top,id:e.pointerId};
  pages.setPointerCapture(e.pointerId);
};
pages.onpointermove=e=>{
  if (!crop?.box || crop.id!==e.pointerId) return;
  const {x,y,width,height}=areaAt(e);
  Object.assign(crop.box.style,{ left:x+'px',top:y+'px',width:width+'px',height:height+'px' });
};
window.addEventListener('pointercancel',()=>{dragging=false; endCrop();});
window.addEventListener('pointerup',async e=>{
  if (dragging) { dragging=false; queueSelection(50); return; }
  if (!crop?.box || crop.id!==e.pointerId) return;
  const {frame,rect}=crop;
  const area=areaAt(e);
  endCrop();
  if (area.width<8 || area.height<6 || !frame?.page) return hint('框选区域太小，请重新框选。',3000);
  anchor={left:rect.left+area.x,right:rect.left+area.x+area.width,top:rect.top+area.y,bottom:rect.top+area.y+area.height};
  $('direction').textContent='框选翻译'; $('source').textContent='';
  show('正在本机识别选中文字…','OCR','loading');
  const controller=request=new AbortController();
  try {
    const text=await recognizeCrop(frame.page,frame.viewport,area,controller.signal);
    if (request!==controller) return;
    selected=pdfLookup(text,dialect);
    void translate(true);
  } catch {
    if (request===controller) {
      releaseOCR();
      show('识别失败，请放大页面后重新框选。','OCR','error');
    }
  }
});
document.addEventListener('keydown',e=>{
  if ($('password').open || e.target.tagName==='INPUT') return;
  if (e.key==='Escape') { endCrop(); dismiss(); window.getSelection().removeAllRanges(); }
  if (e.key==='ArrowLeft') go(pageNo-1);
  if (e.key==='ArrowRight') go(pageNo+1);
});

let generation=0;
async function openFile(file) {
  if (!file) return;
  if (!/\.pdf$/i.test(file.name) && file.type!=='application/pdf') return hint('请选择 PDF 文件。',3500);
  const ticket=++generation;
  dismiss(); endCrop(); resetPages(); releaseOCR(); cache.clear();
  dragging=false;
  $('password').close(); $('pass').value='';
  $('filename').textContent = file.name;
  $('reader').hidden=$('tools').hidden=true;
  $('welcome').hidden=false;
  doc=undefined;
  const previous=job; job=undefined;
  hint('正在本机打开…');
  try {
    await previous?.destroy().catch(()=>{});
    const data = new Uint8Array(await file.arrayBuffer());
    if (ticket!==generation) return;
    job = getDocument({ data, cMapUrl:'/pdf-lib/cmaps/', cMapPacked:true, standardFontDataUrl:'/pdf-lib/standard_fonts/',
      wasmUrl:'/pdf-lib/wasm/', iccUrl:'/pdf-lib/iccs/', isEvalSupported:false, enableXfa:false });
    job.onPassword=(retry,reason)=>{
      if (ticket!==generation) return;
      $('pass-label').textContent=reason===PasswordResponses.INCORRECT_PASSWORD?'密码错误，请重试':'输入文档打开密码';
      $('password').querySelector('form').onsubmit=e=>{
        e.preventDefault(); const value=$('pass').value; $('pass').value=''; $('password').close(); retry(value);
      };
      $('password').showModal(); $('pass').focus();
    };
    const loaded=await job.promise;
    const first=await loaded.getPage(1);
    if (ticket!==generation) return;
    doc=loaded;
    firstSize=first.getViewport({scale:1}); fitWidth=true; pageNo=1;
    $('reader').hidden=$('tools').hidden=false;
    $('welcome').hidden=true;
    hint(); layout();
  } catch {
    if (ticket===generation) {
      $('filename').textContent='';
      hint('无法打开文件，请检查 PDF 是否完整。',5000);
    }
  }
}
function cancelPassword() {
  generation++; $('pass').value=''; $('password').close();
  $('filename').textContent=''; hint(); void job?.destroy().catch(()=>{}); job=undefined;
}
$('pass-cancel').onclick=cancelPassword;
$('password').oncancel=cancelPassword;
$('choose').onclick=$('browse').onclick=()=>$('file').click();
$('file').onchange=()=>{ const file=$('file').files[0]; $('file').value=''; void openFile(file); };
$('choose').disabled=$('browse').disabled=false;
$('browse').textContent='选择 PDF 文件';
// A restored or early selection can precede loading PDF.js on slow connections.
if ($('file').files.length) $('file').onchange();
window.addEventListener('dragover',e=>{ e.preventDefault(); document.body.classList.add('dragging'); });
window.addEventListener('dragleave',e=>{ if (!e.relatedTarget) document.body.classList.remove('dragging'); });
window.addEventListener('drop',e=>{
  e.preventDefault(); document.body.classList.remove('dragging');
  void openFile(e.dataTransfer.files[0]);
});
