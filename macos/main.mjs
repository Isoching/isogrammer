import { createServer } from 'node:http';
import { createServer as tlsServer } from 'node:https';
import { randomBytes, X509Certificate } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { trialStatus,closeTrial } from '../src/chem-runtime.js';
import { createHandlers } from '../src/server.js';
import { openAcademicCorpus } from '../src/academic-corpus.js';
import { openStore } from '../src/store.js';
import { localModels } from './models.mjs';
import { identity, installManifest } from './word.mjs';
import { windowsLink } from './remote.mjs';
import { nativeLive } from './native-live.mjs';
import { readPayload } from '../src/remote-routes.js';

const host='127.0.0.1';
const pages = new Map([['/','desk.html'],['/desk.css','desk.css'],['/desk.js','desk.js']]);
const version=JSON.parse(readFileSync(new URL('../package.json',import.meta.url))).version;
const launch = path => execFile('/usr/bin/open',[path],()=>{});
function bind(server,port) {
  return new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(port,host,()=>{ server.off('error',reject); resolve(server.address().port); });
  });
}
export async function startMac({home=homedir(),port=32167,wordPort=3000,open=launch,request=fetch,connect,windows}={}) {
  const root=windows?.root||join(home,'Library','Application Support','Isogrammer');
  mkdirSync(root,{recursive:true,mode:0o700});
  const corpus=openAcademicCorpus(join(root,'academic.sqlite'));
  const store=openStore(join(root,'isogrammer.sqlite'),2000);
  let http, https, tls, fingerprint, settingUp=false, origin;
  const selections=new Map();
  const remote=windowsLink(root,connect,request);
  async function application(req,res,secure) {
    if (await remote.route(req,res,{port:secure?wordPort:port,http:!secure}))return;
    return (secure?https:http)(req,res);
  }
  function use(models) {
    const config={...models,openai:{},copyleaks:{}};
    http=createHandlers({...config,http:true,port},store,corpus).main;
    https=createHandlers({...config,http:false,port:wordPort},store,corpus).main;
  }
  async function word(generate) {
    if (settingUp) throw Error();
    settingUp=true;
    try {
      const keys=windows?await windows.keys(generate):await identity(root,generate);
      if (!keys) return;
      if (!tls) {
        const endpoint=tlsServer(keys,(req,res)=>application(req,res,true).catch(()=>res.destroy()));
        await bind(endpoint,wordPort);
        tls=endpoint;
      } else tls.setSecureContext(keys);
      fingerprint=new X509Certificate(keys.cert).fingerprint256;
      if(generate && windows) await windows.register();
      if(generate && !windows) {
        await installManifest(home);
        open(join(root,'Isogrammer-localhost.cer'));
      }
    } finally { settingUp=false; }
  }
  const models=localModels(use,request);
  async function route(req,res) {
    const json=(status,obj)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(obj));};
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    if (req.headers.host!==host+':'+port) return json(403,{});
    const path=new URL(req.url,origin).pathname;
    if(pages.has(path) && req.method==='GET') {
      const name=pages.get(path);
      res.setHeader('Content-Security-Policy',"default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'none'");
      res.setHeader('Content-Type',({'html':'text/html','css':'text/css','js':'text/javascript'})[name.split('.')[1]]+'; charset=utf-8');
      return res.end(readFileSync(new URL(name,import.meta.url)));
    }
    if(!path.startsWith('/api/mac/')) return application(req,res,false);
    if (req.headers['x-isogrammer']!=='1' || (req.headers.origin && req.headers.origin!==origin)) return json(403,{});
    if(req.method==='GET' && path==='/api/mac/status') {
      const status=remote.state().connected?{}:await models.refresh();
      return json(200,{...status,trial:trialStatus(),version,platform:windows?'windows':'mac',fingerprint,remote:remote.state()});
    }
    if(req.method!=='POST' || req.headers.origin!==origin) return json(403,{});
    if(path==='/api/mac/cancel') {
      models.cancel();
      return json(200,{});
    }
    if(path==='/api/mac/connect') {
      if(windows)return json(404,{});
      const data=await readPayload(req,256);
      try {
        await remote.pair(data?.code);
        return json(200,remote.state());
      } catch(err){return json(409,{error:err.message});}
    }
    if(path==='/api/mac/disconnect') {
      remote.disconnect();
      return json(200,{});
    }
    if(path==='/api/mac/manuscript'){
      const data=await readPayload(req,32000);
      if(typeof data?.text!=='string'||!data.text.trim()||data.text.length>4000)return json(400,{error:'请检查原文长度。'});
      const id=saveSelection({text:data.text,action:data.action==='library'?'library':'document'});
      return json(200,{id});
    }
    if(path==='/api/mac/selection') {
      const id=req.headers['x-selection-id'];
      const selection=selections.get(id);
      selections.delete(id);
      return selection?json(200,selection):json(404,{error:'选区已过期，请重新选择。'});
    }
    if(path==='/api/mac/word') {
      try { await word(true); return json(200,{fingerprint}); }
      catch { return json(409,{error:windows?'未完成配置。请退出 Word，确认 3000 端口空闲并检查是否允许安装本机证书。':'请先打开一次 Mac Word，再退出 Word 重试。检查 3000 端口、文件访问权限及已有的 Isogrammer.xml。'}); }
    }
    if(path==='/api/mac/extension') {
      open(fileURLToPath(new URL('../browser/',import.meta.url)));
      return json(200,{});
    }
    if(path==='/api/mac/quick' || path==='/api/mac/full') {
      if(!models.start(path.split('/').at(-1))) return json(409,{error:'请先运行 Ollama，并等待当前下载结束。'});
      return json(202,models.state());
    }
    return json(404,{});
  }
  const server=createServer((req,res)=>route(req,res).catch(()=>{
    if(!res.headersSent) res.writeHead(500);
    res.end();
  }));
  try {port=await bind(server,port);}
  catch(error) { if(error.code!=='EADDRINUSE') throw error; port=await bind(server,0); }
  origin='http://'+host+':'+port;
  use({});
  await Promise.all([models.refresh(),word(false).catch(()=>{})]);
  function saveSelection(item){
    const id=randomBytes(24).toString('hex');
    if (selections.size>=8)selections.delete(selections.keys().next().value);
    selections.set(id,item);
    setTimeout(()=>selections.delete(id),45000).unref();
    return id;
  }
  function command(line) {
    if (line==='desk') open(origin+'/');
    if (line==='academic') open(origin+'/#academic');
    if (line==='pdf') open(origin+'/pdf');
    if (line==='panel') open(origin+'/manuscript.html');
    if (line==='word') open(origin+'/#word');
    const match=/^(selection|polish|rewrite|document) (.+)$/.exec(line);
    if (match && match[2].length<=330000) {
      const [,kind,encoded]=match;
      const text=Buffer.from(encoded,'base64').toString('utf8');
      if (!text.trim() || text.length>(kind==='document'?60000:4000)) return;
      const id=saveSelection(kind==='selection'?{text}:{text,action:kind});
      open(origin+(kind==='document'?'/manuscript.html#':'/#')+id);
    }
  }
  function close() {
    closeTrial();
    remote.disconnect();
    models.cancel();
    server.close(); tls?.close();
    selections.clear();
    store.close?.(); corpus.close();
  }
  return {origin,command,close};
}

// Finder may launch through an alias or a translocated path.
if (import.meta.main) {
  process.umask(0o077);
  const app=await startMac();
  const pipe=createInterface({input:process.stdin});
  const live=nativeLive(app.origin,line=>process.stdout.write(line+'\n'));
  pipe.on('line',line=>{if(!live.handle(line))app.command(line);});
  const quit=()=>{live.close();app.close();process.exit(0);};
  process.once('SIGTERM',quit);
  process.once('SIGINT',quit);
  pipe.once('close',quit);
}
