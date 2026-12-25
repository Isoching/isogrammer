// The Mac client authenticates with Microsoft in its own right. It never
// copies a browser cookie or a Microsoft sign-in token from the PC.
import { spawn,execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { chmod,mkdtemp,rename,rm,stat } from 'node:fs/promises';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { connectionLabel } from '../src/remote-routes.js';
const exec=promisify(execFile);
const host='127.0.0.1';

async function validate(path) {
  await exec('/usr/bin/codesign',['--verify','--strict','-R=anchor apple generic and certificate leaf[subject.OU] = "UBF8T346G9"',path]);
}
async function tool(root) {
  const path=join(root,'devtunnel');
  try {
    await stat(path);
    await validate(path);
    return path;
  } catch (err) {
    if(err.code!=='ENOENT') throw Error('微软连接工具未通过签名检查。');
  }
  if(process.platform!=='darwin'||!['arm64','x64'].includes(process.arch))throw Error('请在 Mac 上启用连接。');
  const dir=await mkdtemp(join(root,'download-'));
  try {
    const zip=join(dir,'client.zip');
    const url='https://aka.ms/TunnelsCliDownload/osx-'+process.arch+'-zip';
    await exec('/usr/bin/curl',['-fsSL','--proto','=https','--proto-redir','=https','--max-time','180','--max-filesize','60000000','-o',zip,url]);
    await exec('/usr/bin/ditto',['-x','-k',zip,dir]);
    const file=join(dir,'devtunnel');
    await chmod(file,0o700);
    await validate(file);
    await rename(file,path);
    return path;
  } catch {throw Error('微软连接工具下载或签名验证失败，请检查网络和 Mac 的安全策略。');}
  finally {await rm(dir,{recursive:true,force:true});}
}

export function findHost(rows) {
  const hosts=rows.tunnels.filter(t=>t.hostConnections>0 && t.labels?.includes(connectionLabel));
  if (hosts.length!==1)throw Error(hosts.length?'同一账号有多台主机，请仅保留一个新版远程窗口。':'未找到主机。请确认两端使用同一个微软账号，并已启动 Windows 连接版。');
  const id=hosts[0].tunnelId;
  if(typeof id!=='string'||!/^[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)?$/i.test(id))throw Error('连接信息不完整。');
  return id;
}
export function hostPort(info) {
  // devtunnel show --json wraps its result in "tunnel". Older clients may return the object directly.
  const tunnel=info && Object.hasOwn(info,'tunnel') ? info.tunnel : info;
  if(tunnel?.hostConnections===0)throw Error('Windows 主机已离线，请检查远程窗口和网络。');
  const ports=tunnel?.ports;
  if(!Array.isArray(ports)||ports.length!==1)throw Error('无法确定 Windows 的连接端口，请检查是否运行了 Mac Word 连接版。');
  const value=ports[0]?.portNumber;
  const port=typeof value==='string' && /^\d{4,5}$/.test(value)?Number(value):value;
  if(!Number.isInteger(port)||port<1024||port>65535||[3000,3001,11434].includes(port))throw Error('Windows 返回的端口无效，连接已停止。');
  return port;
}

async function free(port) {
  const probe=createServer();
  await new Promise((resolve,reject)=>{
    probe.once('error',()=>reject(Error('Mac 上的连接端口正在使用，请退出其他 Isogrammer 实例后重试。')));
    probe.listen(port,host,()=>probe.close(resolve));
  });
}

// Probe without a code. A forwarded socket can open before the host is reachable.
// The CLI's console messages can vary between platforms and locales.
export async function waitForGateway(port,signal,request=fetch) {
  const url='http://'+host+':'+port+'/api/word/status';
  while(!signal.aborted) {
    try {
      const response=await request(url,{headers:{'X-Isogrammer':'1'},redirect:'error',
        signal:AbortSignal.any([signal,AbortSignal.timeout(3500)])});
      if(response.status===401 && response.headers.get('content-type')?.startsWith('application/json')) {
        const data=await response.json();
        if(data.code==='isogrammer_pair_required'||data.error==='请在远程助手首页重新配对。')return;
      } else await response.body?.cancel();
    } catch {
      // The tunnel may still be starting. The caller limits the whole wait.
    }
    await delay(350,undefined,{signal});
  }
  signal.throwIfAborted();
}

export async function connectTunnel(root,step,signal) {
  step('正在检查微软连接工具，首次使用需要下载…');
  const cli=await tool(root);
  signal.throwIfAborted();
  const run=async(...args)=>JSON.parse((await exec(cli,[...args,'--json'],{signal,timeout:35000})).stdout);
  step('请在默认浏览器登录与 Windows 相同的 Microsoft 账号。');
  try {await exec(cli,['user','login','--use-browser-auth'],{signal,timeout:240000});}
  catch {throw Error('微软登录未完成或已超时，请重试。');}
  step('正在查找你的 Windows 主机…');
  const id=findHost(await run('list','--labels',connectionLabel));
  const port=hostPort(await run('show',id));
  await free(port);
  signal.throwIfAborted();
  step('正在建立专用连接…');
  const proc=spawn(cli,['connect',id],{stdio:'ignore'});
  const closed=new AbortController();
  proc.once('error',()=>closed.abort());
  let ended=false;
  const stop=()=>{if(!ended)proc.kill();};
  process.once('exit',stop);
  signal.addEventListener('abort',stop,{once:true});
  proc.once('close',()=>{
    ended=true;
    closed.abort();
    process.off('exit',stop);
    signal.removeEventListener('abort',stop);
  });
  try {
    const ready=AbortSignal.any([signal,closed.signal,AbortSignal.timeout(35000)]);
    await waitForGateway(port,ready);
    ready.throwIfAborted();
  } catch {
    stop();
    throw Error('未能通过专用连接访问 Windows 助手，请检查两端网络和账号权限。');
  }
  return {port,stop,alive:()=>!ended && proc.exitCode===null && !proc.killed};
}
