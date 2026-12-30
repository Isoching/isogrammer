import { Readable } from 'node:stream';
import { createInterface } from 'node:readline';

const ollama='http://127.0.0.1:11434/api/';
export const options = { quick:'qwen3:1.7b', full:'qwen3:8b' };

export function selectModels(available) {
  const first = (...candidates) => candidates.find(name=>available.includes(name));
  const core = first(options.full,'qwen2.5:7b','qwen3:4b','qwen2.5:3b',options.quick,'qwen2.5:1.5b');
  const quick = first(options.quick,'qwen2.5:1.5b');
  return {ollamaModel:core,ollamaTranslationModel:quick,ollamaFastModel:quick};
}

export function localModels(onChange, request = fetch) {
  let current = {}, online = false, task, pending, download;
  const state = () => ({online, main:current.ollamaModel, quick:current.ollamaTranslationModel, targets:options, task});
  async function refresh() {
    if (pending) return pending;
    pending = (async()=>{
      let next;
      try {
        const res = await request(ollama+'tags',{signal:AbortSignal.timeout(1500),redirect:'error'});
        if (!res.ok) throw Error();
        const { models } = await res.json();
        next=selectModels(models.filter(x=>!x.remote_host && !x.remote_model).map(x=>x.name));
        online = true;
      } catch { next={}; online=false; }
      if (JSON.stringify(current)!==JSON.stringify(next)) {
        current=next;
        onChange(next);
      }
      return state();
    })();
    try { return await pending; } finally { pending=undefined; }
  }
  async function pull(model) {
    try {
      download=new AbortController();
      const res=await request(ollama+'pull',{method:'POST',redirect:'error',signal:AbortSignal.any([download.signal,AbortSignal.timeout(7200000)]),
        headers:{'Content-Type':'application/json'},body:JSON.stringify({model,stream:true})});
      if(!res.ok) throw Error();
      let success=false;
      for await (const line of createInterface({input:Readable.fromWeb(res.body)})) {
        const row=JSON.parse(line);
        if (row.error) throw Error();
        if (row.total && row.completed) task.percent=Math.min(99,Math.max(task.percent,Math.floor(100*row.completed/row.total)));
        if (row.status==='success') success=true;
      }
      if(!success) throw Error();
      // A status poll started before the pull completed may still list the old model.
      if(pending) await pending;
      await refresh();
      if(![current.ollamaModel,current.ollamaTranslationModel].includes(model)) throw Error();
      task={model,done:true};
    } catch { task={model,error:true,cancelled:download?.signal.aborted}; }
    finally {download=undefined;}
  }
  return {state,refresh,cancel(){download?.abort();},start(kind) {
    if (!Object.hasOwn(options,kind) || !online || (task && !task.done && !task.error)) return false;
    if([current.ollamaModel,current.ollamaFastModel].includes(options[kind]))return false;
    task={model:options[kind],percent:0};
    void pull(task.model);
    return true;
  }};
}
