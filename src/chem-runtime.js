// Optional local-only Qwen3 trial. Never register a model or forward a draft to a remote provider.
import {spawn} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import {createReadStream,existsSync} from 'node:fs';
import {stat} from 'node:fs/promises';
import {availableParallelism,homedir} from 'node:os';
import {isAbsolute,join,resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {RequestError} from './errors.js';

export const baseHash='a3de86cd1c132c822487ededd47a324c50491393e6565cd14bafa40d0b8e686f';
export const adapterHash='b6eca631be0f2480ca91bc8b02e2a56d4b9badcd11b2107a1b456f692e976607';
export const adapterName='isogrammer-qwen3-8b-r8.gguf';
const examples='Polish: We conducted an investigation of the cooling rate.\nWe investigated the cooling rate.\n'+
  'Polish: The solvent was recovered at 42 °C.\nThe solvent was recovered at 42 °C.\n'+
  'Polish: The pressure losses were the subject of a study.\nThe pressure losses were studied.\n';

export function localFiles(env=process.env,os=process.platform,home=homedir()) {
  const windows=os==='win32';
  const user=windows?join(env.LOCALAPPDATA||join(home,'AppData','Local'),'Isogrammer'):
    join(home,'Library','Application Support','Isogrammer');
  const find=paths=>paths.find(f=>f&&isAbsolute(f)&&existsSync(f));
  const model=find([env.OLLAMA_MODELS,join(user,'ollama','models'),join(home,'.ollama','models')]
    .filter(folder=>folder&&isAbsolute(folder)).map(folder=>join(folder,'blobs','sha256-'+baseHash)));
  const adapter=find([join(user,'adapters',adapterName)]);
  const exe=windows?'llama-server.exe':'llama-server';
  const server=find([env.ISOGRAMMER_LLAMA_SERVER,...(windows?[
    join(user,'ollama','bin','lib','ollama',exe),
    join(env.LOCALAPPDATA||join(home,'AppData','Local'),'Programs','Ollama','lib','ollama',exe)
  ]:['/Applications/Ollama.app/Contents/Resources/ollama/lib/ollama/llama-server',
      '/Applications/Ollama.app/Contents/Resources/llama-server',
      '/opt/homebrew/bin/llama-server','/usr/local/bin/llama-server'])]);
  return {model,adapter,server};
}

const errors={
  model:'未找到匹配的本机 Qwen3 8B Q4_K_M。请检查模型版本，或继续使用普通润色。',
  adapter:'未安装匹配的化工试用权重。请按发布说明安装，或继续使用普通润色。',
  server:'未找到本机 llama-server。请检查运行库，或继续使用普通润色。',
  failed:'本机对照引擎未能完成处理。请检查运行库版本和可用内存，或继续使用普通润色。'
};
const invalid=k=>new RequestError(503,errors[k]);
export function trialStatus(){
  const paths=localFiles();
  const missing=['adapter','model','server'].filter(k=>!paths[k]);
  return {ready:missing.length===0,missing};
}
const checked=new Map();
async function verify(file,expected,signal) {
  const info=await stat(file);
  const key=[file,info.ino,info.size,info.mtimeMs,info.ctimeMs].join('#');
  if(checked.get(expected)===key)return;
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(file,{signal,highWaterMark:2**21}))hash.update(chunk);
  if(hash.digest('hex')!==expected)throw invalid(expected===baseHash?'model':'adapter');
  checked.set(expected,key);
}

// A single serial worker keeps both sides of a comparison on the same weights.
let worker,busy=false,idle;
export function closeTrial(){
  clearTimeout(idle);
  const old=worker;
  worker=undefined;
  if(old?.child.exitCode===null&&!old.child.killed)old.child.kill();
}
process.once('exit',closeTrial);
async function launch(files,signal) {
  const {model,adapter,server}=files;
  const secret=randomBytes(32).toString('hex');
  const child=spawn(server,['--model',model,'--host','127.0.0.1','--port','0','--no-webui','--no-warmup',
    '-c','2048','-np','1','-t',String(Math.min(13,availableParallelism())),
    '-tb',String(Math.min(17,availableParallelism())),'-ngl','0','--lora-init-without-apply','--lora',adapter],
    {windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,LLAMA_API_KEY:secret}});
  const state=worker={child,files};
  let port,buffer='',failed=false;
  const ended=()=>{failed=true;if(worker===state)worker=undefined;};
  child.on('error',ended);
  child.once('exit',ended);
  // Use the OS-assigned port reported by this child, never a user-provided URL.
  function startup(chunk){
    if(port)return;
    buffer=(buffer+chunk.toString()).slice(-4096);
    const match=buffer.match(/listening on http:\/\/127\.0\.0\.1:(\d+)(?=\D)/i);
    if(match){port=Number(match[1]);buffer='';}
  }
  child.stdout.on('data',startup);child.stderr.on('data',startup);
  state.api=async (route,abort,body)=>{
    if(failed||worker!==state||!port)throw invalid('failed');
    const res=await fetch('http://127.0.0.1:'+port+'/'+route,{redirect:'error',signal:abort,
      headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},
      ...(body?{method:'POST',body:JSON.stringify(body)}:{})});
    if(!res.ok)throw invalid('failed');
    return res.json();
  };
  const deadline=Date.now()+90000;
  while(!port && !failed && Date.now()<deadline)await delay(100,null,{signal});
  if(failed||!port)throw invalid('failed');
  const adapters=await state.api('lora-adapters',signal);
  if(adapters.length!==1||adapters[0].id!==0||resolve(adapters[0].path)!==resolve(adapter))throw invalid('failed');
  return state;
}
export async function generatePair(source,abort){
  if(busy)throw new RequestError(409,'本机正在对照润色，请等待上一句完成。');
  busy=true;clearTimeout(idle);
  const timeout=AbortSignal.timeout(180000);
  const signal=abort?AbortSignal.any([abort,timeout]):timeout;
  try{
    const files=localFiles();
    for(const key of ['adapter','model','server'])if(!files[key])throw invalid(key);
    await verify(files.adapter,adapterHash,signal);
    await verify(files.model,baseHash,signal);
    if(worker&&JSON.stringify(worker.files)!==JSON.stringify(files))closeTrial();
    const active=worker||await launch(files,signal);
    const answers=[];
    for(const scale of [0,1]){
      const r=await active.api('completion',signal,{prompt:examples+'Polish: '+source+'\n',temperature:0,
        n_predict:300,seed:14605,stop:['\n'],cache_prompt:false,lora:[{id:0,scale}]});
      if(typeof r.content!=='string'||r.truncated||r.stop_type!=='word')throw invalid('failed');
      answers.push(r.content.trim());
    }
    idle=setTimeout(closeTrial,90000);idle.unref();
    return answers;
  }catch(error){
    closeTrial();
    abort?.throwIfAborted();
    throw error instanceof RequestError?error:invalid('failed');
  }finally{busy=false;}
}
