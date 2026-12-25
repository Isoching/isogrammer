// Isolated-world helper shared by the toolbar and its tests. No permissions,
// listeners or document access until the user enables the extension on a tab.
(() => {
  const boundary = '\uFFFC';
  const MAX = 60000;
  const privateField = /pass(?:word|code|wd)|one[- ]?time|(?:^|[^a-z])otp\b|cc-|cvv|cvc|card[- _]?number|credit[- _]?card|security[- _]?code|(?:api|private)[- _]?key|secret|密码|验证码|密钥|银行卡|身份证/i;
  const sensitive = text => /验证码|密码|私钥|密钥|身份证|(?:password|passcode|one[- ]time code|verification code|api[_ -]?key|access[_ -]?token|secret|cvv|cvc)\s*[:=号 ]|(?:sk-|ghp_|github_pat_)[\w-]{12,}|-----BEGIN [^\n]*PRIVATE KEY|(?:^|\D)(?:\d[ -]?){13,19}(?!\d)|^\s*[\d -]{4,20}\s*$/i.test(text);
  const blocked = '[inert],[aria-hidden="true"],[hidden],input[type="password"],[aria-disabled="true"]';
  const protectedNode = blocked + ',[contenteditable="false"],[data-mention],img,svg,canvas,script,style,iframe,input,textarea,button,select,blockquote[type="cite"],#divRplyFwdMsg,.gmail_quote,[data-marker="__QUOTED_TEXT__"]';
  const isField = el => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
  function valid(el) {
    if (!el?.isConnected || el.closest(blocked)) return false;
    if (el instanceof HTMLInputElement && !['text','search'].includes(el.type)) return false;
    if (isField(el) && (el.disabled || el.matches(':disabled'))) return false;
    const style=getComputedStyle(el);
    if(style.display==='none'||style.visibility!=='visible'||(style.webkitTextSecurity&&style.webkitTextSecurity!=='none'))return false;
    const label=['type','name','id','autocomplete','aria-label','placeholder','data-placeholder'].map(a=>el.getAttribute(a)).join(' ');
    return !privateField.test(label) && ![...el.labels??[]].some(item=>privateField.test(item.textContent));
  }
  // Stay in the current paragraph. Mask common paper abbreviations and
  // split only at sentence punctuation, never at a decimal separator.
  function sentence(text,caret){
    let start=caret, end=caret;
    while(start>0&&!/[\n\r\uFFFC]/.test(text[start-1]))start--;
    while(end<text.length&&!/[\n\r\uFFFC]/.test(text[end]))end++;
    const paragraph=text.slice(start,end);
    const masked=paragraph.replace(/\b(?:Dr|Prof|Mr|Ms|Mrs|Fig(?:s)?|Eq(?:s)?|Ref(?:s)?|No|vs|e\.g|i\.e|et al)\./gi,m=>m.replaceAll('.','·'));
    let from=start;
    for (const point of masked.matchAll(/[.!?。！？]+["'”’)]*(?=\s|$)/g)){
      const to=start+point.index+point[0].length;
      if(caret<=to || !text.slice(to,caret).trim()) return [from,to];
      from=to;
    }
    return [from,end];
  }
  function parts(text) {
    if (!text.trim() || text.length>MAX || text.includes(boundary) || sensitive(text)) return [];
    const chunks=[];
    let offset=0;
    while(offset<text.length) {
      let end=Math.min(offset+4000,text.length);
      if(end<text.length){
        const section=text.slice(offset,end);
        const stop=[...section.matchAll(/[\r\n]+|[.!?]["'”’)]*(?=\s)/g)].at(-1);
        end=offset+(stop ? stop.index+stop[0].length : section.lastIndexOf(' '));
        if(end<=offset || chunks.length>=48) return [];
      }
      const segment=text.slice(offset,end);
      const from=offset+segment.length-segment.trimStart().length;
      const to=offset+segment.trimEnd().length;
      if(from<to)chunks.push({from,to,text:text.slice(from,to)});
      offset=end;
    }
    return chunks;
  }
  function context(value,start,end){
    const before=value.slice(Math.max(0,start-500),start).split(boundary).at(-1);
    const after=value.slice(end,end+500).split(boundary)[0];
    if(sensitive(before)||sensitive(after))return;
    return {before,after};
  }

  // Build a read-only projection of a rich editor. A protected subtree is
  // represented by a hard boundary; its descendants are never read.
  function richView(el,selection){
    if(!selection || selection.rangeCount!==1)return;
    const range=selection.getRangeAt(0);
    if(!el.contains(range.commonAncestorContainer)) return;
    const runs=[];
    let value='',start,end,nodes=0;
    function point(node,index){
      if(range.startContainer===node && range.startOffset===index)start=value.length;
      if(range.endContainer===node && range.endOffset===index)end=value.length;
    }
    function visit(node,depth){
      if(++nodes>10000||depth>80||value.length>MAX)return false;
      if(node.nodeType===Node.TEXT_NODE){
        if(range.startContainer===node)start=value.length+range.startOffset;
        if(range.endContainer===node)end=value.length+range.endOffset;
        runs.push({node,from:value.length,to:value.length+node.length});
        value+=node.data;return true;
      }
      if(node.nodeType!==Node.ELEMENT_NODE)return true;
      if(node!==el && (node.matches(protectedNode) || !valid(node))){value+=boundary;return true;}
      if(node.tagName==='BR'){value+='\n';return true;}
      const block=node!==el && /^(P|DIV|LI|H[1-6]|PRE|BLOCKQUOTE|TD|TH)$/.test(node.tagName);
      if(block && value && !value.endsWith('\n'))value+='\n';
      let i=0;
      for(const child of node.childNodes){
        point(node,i++);
        if(!visit(child,depth+1))return false;
      }
      point(node,i);
      if(block && !value.endsWith('\n'))value+='\n';
      return true;
    }
    if(!visit(el,0)||start==null||end==null||value.length>MAX)return;
    return {value,start,end,runs};
  }
  function view(el) {
    if(!valid(el))return;
    if(isField(el))return {value:el.value,start:el.selectionStart,end:el.selectionEnd};
    if(el.isContentEditable)return richView(el,document.getSelection());
  }
  function capture(el,mode) {
    if(!valid(el))return;
    if(!isField(el)&&!el.isContentEditable) {
      if(mode==='full'||mode==='live')return;
      const sel=document.getSelection();
      if(sel?.rangeCount!==1||sel.isCollapsed)return;
      const range=sel.getRangeAt(0);
      const parent=range.commonAncestorContainer;
      const box=parent.nodeType===Node.ELEMENT_NODE?parent:parent.parentElement;
      if(!valid(box)||box.closest('input,textarea,[contenteditable="false"]'))return;
      const text=range.toString();
      if(text.length<=4000 && text.trim()&&!sensitive(text))return {el,text,writable:false};
      return;
    }
    const state=view(el);
    if(!state)return;
    const {value,start,end,runs}=state;
    let from=start, to=end;
    if(mode==='full'){
      if(el.readOnly||el.getAttribute('aria-readonly')==='true')return;
      from=0;to=value.length;
    }
    else if(mode==='live'&&(start!==end||el.readOnly||el.getAttribute('aria-readonly')==='true'))return;
    else if(start===end&&mode!=='selection') [from,to]=sentence(value,start);
    while(from<to&&/\s/.test(value[from]))from++;
    while(to>from&&/\s/.test(value[to-1]))to--;
    if(from===to||to-from>(mode==='full'?MAX:mode==='live'?900:4000))return;
    const text=value.slice(from,to);
    if(text.includes(boundary)||sensitive(text))return;
    const run=runs?.find(item=>from>=item.from&&to<=item.to);
    const writable=!el.readOnly && el.getAttribute('aria-readonly')!=='true' &&
      (!runs||!!run&&!run.node.parentElement.closest('a,[contenteditable="false"]'));
    return {el,value,start,end,from,to,text,run,writable};
  }
  function unchanged(item) {
    if(!item?.writable||item.el.readOnly||item.el.getAttribute('aria-readonly')==='true')return false;
    const state=view(item.el);
    return !!state&&state.value===item.value&&state.start===item.start&&state.end===item.end&&
      (!item.run || state.runs.some(r=>r.node===item.run.node&&r.from===item.run.from&&r.to===item.run.to&&!r.node.parentElement.closest('a')));
  }
  function apply(item,result) {
    if(!unchanged(item)||!result)return false;
    const {el,value,from,to,run}=item;
    if(run && /[\r\n]/.test(result))return false;
    if(el instanceof HTMLInputElement && /[\r\n]/.test(result))return false;
    if(isField(el)&&el.maxLength>=0&&value.length-(to-from)+result.length>el.maxLength)return false;
    if(document.activeElement!==el)el.focus({preventScroll:true});
    if(document.activeElement!==el||!unchanged(item))return false;
    if(run){
      const range=document.createRange();
      range.setStart(run.node,from-run.from);range.setEnd(run.node,to-run.from);
      const sel=document.getSelection();sel.removeAllRanges();sel.addRange(range);
      // Use the editor's own undo-aware insertion. Never replace innerHTML,
      // split formatted spans or send Enter to a messenger.
      return document.execCommand('insertText',false,result);
    }
    if(!el.dispatchEvent(new InputEvent('beforeinput',{bubbles:true,cancelable:true,inputType:'insertReplacementText',data:result})))return false;
    if(!unchanged(item)||document.activeElement!==el)return false;
    el.setRangeText(result,from,to,'end');
    el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertReplacementText',data:result}));
    return el.value===value.slice(0,from)+result+value.slice(to);
  }
  // A keypress should not serialize a long document. Save only the caret
  // position until typing pauses; a changed editor or caret cancels the job.
  function caret(el){
    if(!valid(el)||el.readOnly||el.getAttribute('aria-readonly')==='true')return;
    if(isField(el)){
      const offset=el.selectionStart;
      if(offset!==el.selectionEnd)return;
      return ()=>el.selectionStart===offset&&el.selectionEnd===offset;
    }
    if(!el.isContentEditable)return;
    const sel=document.getSelection();
    if(!sel?.isCollapsed||!el.contains(sel.anchorNode))return;
    const {anchorNode,anchorOffset}=sel;
    return ()=>sel.isCollapsed&&sel.anchorNode===anchorNode&&sel.anchorOffset===anchorOffset;
  }
  globalThis.isogrammerEditor={capture,unchanged,apply,sentence,parts,context,sensitive,caret};
})();
