import { randomBytes } from 'node:crypto';
import { allowedTool,readPayload } from '../src/remote-routes.js';
import { connectTunnel } from './connector.mjs';
import { extensionOrigin } from '../src/desktop.js';

export function windowsLink(root,connect=connectTunnel,request=fetch) {
  let active, pending, stage='';
  function disconnect() {
    pending?.abort();
    pending=undefined;
    stage='';
    if(active) {
      const old=active;
      active=undefined;
      old.controller.abort();
      old.tunnel.stop();
    }
  }
  function state() {
    if(active && (!active.tunnel.alive() || Date.now()>=active.expires)) {
      disconnect();
      stage='远程会话已结束，请重新连接。';
    }
    return {connected:!!active,connecting:!!pending,stage,id:active?.id};
  }
  async function pair(code) {
    if(pending)throw Error('连接正在进行，请稍候。');
    if(typeof code!=='string'||!/^[0-9a-f]{12}$/i.test(code.replace(/[\s-]/g,'')))throw Error('请输入 Windows 窗口的 12 位配对码。');
    disconnect();
    const controller=pending=new AbortController();
    const {signal}=controller;
    const step=value=>{if(pending===controller)stage=value;};
    let tunnel;
    try {
      tunnel=await connect(root,step,signal);
      signal.throwIfAborted();
      const address='http://127.0.0.1:'+tunnel.port;
      const headers={'X-Isogrammer':'1','Content-Type':'application/json',Origin:address};
      step('正在核对配对码…');
      const response=await request(address+'/api/pair',{method:'POST',headers,redirect:'error',
        body:JSON.stringify({code}),signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])});
      if(!response.ok)throw Error(response.status===429?'请等一分钟后再配对。':'配对失败，请使用新 Windows 远程窗口中的配对码。');
      const cookie=response.headers.get('set-cookie')?.split(';')[0];
      if(!/^__Host-isogrammer-remote=[a-f0-9]{64}$/.test(cookie))throw Error('主机没有确认连接。');
      headers.Cookie=cookie;
      const probe=await request(address+'/api/word/status',{headers,redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])});
      if(!probe.ok || (await probe.json()).academicProvider!=='Ollama')throw Error('主机未开启 Word 模式或 Ollama 不可用。');
      signal.throwIfAborted();
      active={controller,tunnel,address,headers,id:randomBytes(16).toString('hex'),expires:Date.now()+12*3600000};
      step('已连接 Windows。请重新打开 Word 侧栏和已打开的 PDF 页面。');
    } catch(err){
      tunnel?.stop();
      const safe=err.message.length<100 && /[\u4e00-\u9fff]/.test(err.message)?err.message:'未能连接 Windows，请检查两端网络、账号和远程窗口。';
      step(safe);
      throw Error(safe);
    } finally {if(pending===controller)pending=undefined;}
  }

  async function route(req,res,{port,http}) {
    const origin=(http?'http':'https')+'://'+req.headers.host;
    const path=req.url.split('?')[0];
    if(!path.startsWith('/api/')||path==='/api/version')return false;
    const tool=path.slice(5);
    const id=req.headers['x-isogrammer-link'];
    const respond=(status,value)=>{
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
      res.end(JSON.stringify(value));
      return true;
    };
    const reload=()=>respond(409,{error:'远程连接已变化，请在 Mac 助手中确认连接，重新打开此页面或 Word 侧栏。'});
    if(!state().connected) return id ? reload() : false;
    const link=active;
    const ext=!http && tool==='desktop' && req.headers.origin===extensionOrigin;
    if(!['127.0.0.1:'+port,'localhost:'+port].includes(req.headers.host) ||
        req.headers['x-isogrammer']!=='1' || (!ext && req.headers.origin && req.headers.origin!==origin)) {
      return respond(403,{error:'请使用本机助手。'});
    }
    if(!allowedTool(req.method,tool))return respond(404,{error:'远程模式不提供此服务。'});
    // A document open before pairing must never start sending its contents silently.
    if(tool!=='status'&&!ext&&id!==link.id)return reload();
    const controller=new AbortController();
    res.once('close',()=>controller.abort());
    const signal=AbortSignal.any([controller.signal,link.controller.signal,AbortSignal.timeout(400000)]);
    try {
      const data=req.method==='POST'?await readPayload(req):undefined;
      if(req.method==='POST'&&!data)return respond(400,{error:'请检查输入长度。'});
      if(data?.localOnly===true||ext&&data?.live===true)return respond(409,{error:'此操作仅支持本机，请先断开 Windows 远程模式。'});
      if(active!==link||!link.tunnel.alive())return reload();
      const result=await request(link.address+'/api/word/'+tool,{method:req.method,headers:link.headers,
        body:data?JSON.stringify(data):undefined,redirect:'error',signal});
      if(result.status===401){if(active===link)disconnect();return reload();}
      const value=await result.json();
      if(tool==='status'&&result.ok){
        value.remote=true;
        value.remoteSession=link.id;
      }
      if(active!==link)return reload();
      return respond(result.status,value);
    } catch {
      if(!res.destroyed)respond(502,{error:'无法连接 Windows 主机，请检查远程窗口，或在 Mac 助手中重新配对。'});
      return true;
    }
  }
  return {pair,state,disconnect,route};
}
