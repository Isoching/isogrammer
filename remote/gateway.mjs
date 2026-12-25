// The only listener is loopback. The optional private relay has its own account check.
import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pdfAsset, pdfPolicy } from '../src/pdf-assets.js';
import { workspaceFile,workspaceAPI } from './office.mjs';
import { readPayload } from '../src/remote-routes.js';

const cookieName='__Host-isogrammer-remote';
const hostApi='https://localhost:3000/api/';
const local='127.0.0.1';
const actions=new Set(['translate','check','polish','rewrite','suggest','draft']);
const types={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',png:'image/png'};
const policy="default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'none'";
const read=name=>readFileSync(new URL(name,import.meta.url));
const files=new Map([
  ['/','desk.html'],['/remote.js','desk.js'],['/remote.css','desk.css'],['/desk.css','../macos/desk.css'],
  ...['assets/icon-32.png','assets/icon-80.png','pdf.js','pdf.css','pdf-text.js','pdf-ocr.js','translation.js','translation-terms.js']
    .map(name=>['/'+name,'../public/'+name]),
  ['/pdf','../public/pdf.html']
]);
const publicFiles=new Set(['/','/remote.js','/remote.css','/desk.css','/assets/icon-32.png','/assets/icon-80.png']);
const assets=new Map();
for (const [path,file] of files) {
  let body=read(file);
  if(path==='/pdf') body=body.toString().replace('<html lang="zh-CN">','<html lang="zh-CN" data-remote>')
    .replace('在本机阅读和翻译，原文件保持不变','文件及 OCR 留在此浏览器。词典未命中的选区会传给 Windows 主机翻译。');
  assets.set(path,{body,type:types[file.split('.').at(-1)]});
}
function json(res,status,data) {
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});
  res.end(JSON.stringify(data));
}
function cookie(res,value,seconds) {
  res.setHeader('Set-Cookie',cookieName+'='+value+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+seconds);
}
export function pairingCode() {
  return randomBytes(6).toString('hex').toUpperCase();
}
export function createGateway({code=pairingCode(),client=fetch,clock=Date.now}={}) {
  let failures=0,lockedUntil=0,inflight=0;
  const office=workspaceAPI(client,json);
  const sessions=new Map();
  const server=createServer({headersTimeout:15000,requestTimeout:30000},(req,res)=>{
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Security-Policy',policy);
    handle(req,res).catch(()=>{
      if(!res.headersSent && !res.destroyed) json(res,502,{error:'Windows 助手暂时不可用，请检查主机服务和 Ollama。'});
      else if(!res.writableEnded) res.destroy();
    });
  });
  async function handle(req,res) {
    const port=server.address().port;
    const host=req.headers.host;
    const loopback=h=>h===local+':'+port||h==='localhost:'+port;
    const relay=h=>/^[a-z0-9-]+\.[a-z0-9-]+\.devtunnels\.ms$/i.test(h);
    const denied=()=>json(res,403,{error:'请从 Windows 窗口中的私有地址访问。'});
    if(!loopback(host)&&!relay(host)) return denied();
    if(!req.url.startsWith('/') || req.url.startsWith('//')) return denied();
    const path=req.url.split('?')[0];
    const get=req.method==='GET';
    if(!get && req.method!=='POST') return json(res,405,{});
    if(!get || path.startsWith('/api/')) {
      if(req.headers['x-isogrammer']!=='1') return denied();
      const site=req.headers['sec-fetch-site'];
      if(site && site!=='same-origin') return denied();
      // The launcher preserves Host and Origin. Accept only same-origin requests.
      const origin=req.headers.origin;
      if(!get && !origin) return denied();
      if(origin) {
        let from;
        try {from=new URL(origin);} catch {return denied();}
        if(from.host!==host || from.origin!==origin || from.protocol!==(loopback(host)?'http:':'https:')) return denied();
      }
    }
    const token=(req.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith(cookieName+'='))?.slice(cookieName.length+1);
    const now=clock();
    for(const [key,expiry] of sessions) if (expiry<=now) sessions.delete(key);
    if(!get && path==='/api/pair') {
      if(now<lockedUntil) return json(res,429,{error:'尝试次数过多，请稍等一分钟再试。'});
      const body=await readPayload(req,192);
      const attempt=typeof body?.code==='string'?body.code.toUpperCase().replace(/[\s-]/g,''):'';
      if(!/^[A-F0-9]{12}$/.test(attempt)||!timingSafeEqual(Buffer.from(attempt),Buffer.from(code))) {
        if(++failures>=6) {lockedUntil=now+60000;failures=0;}
        return json(res,403,{error:'配对码不正确，请查看当前 Windows 窗口。'});
      }
      failures=0;
      if(sessions.size>=4) sessions.delete(sessions.keys().next().value);
      const key=randomBytes(32).toString('hex');
      sessions.set(key,now+12*3600000);
      cookie(res,key,12*3600);
      return json(res,200,{ok:true});
    }
    if(!sessions.has(token) && !(get && publicFiles.has(path))) {
      if(get&&['/pdf','/workspace','/download/mac'].includes(path)){res.writeHead(303,{Location:'/'});return res.end();}
      return json(res,401,{code:'isogrammer_pair_required',error:'请在远程助手首页重新配对。'});
    }
    if(path.startsWith('/api/word/')) return office(req,res,path.slice('/api/word/'.length));
    if(get) {
      if(await workspaceFile(path,res))return;
      if(path.startsWith('/pdf-lib/')&&await pdfAsset(path,res))return;
      const asset=assets.get(path);
      if(asset) {
        if(path==='/pdf') res.setHeader('Content-Security-Policy',pdfPolicy);
        res.writeHead(200,{'Content-Type':asset.type});
        return res.end(asset.body);
      }
    }
    if(!get&&path==='/api/logout'){
      sessions.delete(token);
      cookie(res,'',0);
      return json(res,200,{ok:true});
    }
    const status=get && path==='/api/remote';
    if(!status && (get||path!=='/api/desktop')) return json(res,404,{error:'此功能不对远程浏览器开放。'});
    const controller=new AbortController();
    res.once('close',()=>controller.abort());
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(status?6500:190000)]);
    const headers={'X-Isogrammer':'1'};
    if(status) {
      const response=await client(hostApi+'status',{headers,signal,redirect:'error'});
      if(!response.ok) throw Error();
      const {version,academicProvider}=await response.json();
      return json(res,200,{version,model:academicProvider==='Ollama'});
    }
    const data=await readPayload(req,32000);
    if(!actions.has(data?.action)||typeof data.text!=='string'||!data.text.trim()||data.text.length>4000)
      return json(res,400,{error:'请选择支持的操作，并输入 1 至 4,000 个字符。'});
    if(inflight>=3) return json(res,429,{error:'Windows 主机正忙，请稍后再试。'});
    inflight++;
    try {
      const {action,text,scene,style,dialect}=data;
      const input={action,text};
      for(const [key,value] of Object.entries({scene,style,dialect}))
        if(typeof value==='string'&&value.length<=24)input[key]=value;
      const response=await client(hostApi+'desktop',{method:'POST',headers:{...headers,'Content-Type':'application/json'},
        body:JSON.stringify(input),redirect:'error',signal});
      const {result,notes,route,error}=await response.json();
      if(!response.ok) return json(res,response.status,{error:/[\u4e00-\u9fff]/.test(error)?error:'请检查 Windows 上的模型是否可用，或稍后重试。'});
      return json(res,200,{result,notes,route});
    } finally {inflight--;}
  }
  return {code,server,listen:()=>new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(0,local,()=>{server.off('error',reject);resolve(server.address().port);});
  })};
}
