import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { createGateway } from './gateway.mjs';
import { connectionLabel } from '../src/remote-routes.js';

const cli=fileURLToPath(new URL('../.data/remote-tools/devtunnel.exe',import.meta.url));

export function hostingArgs(port) {
  if(!Number.isInteger(port)||port<1024||port>65535||[3000,3001,11434].includes(port)) throw Error('端口异常，请重新启动。');
  return ['host','-p',String(port),'--protocol','http','--host-header','unchanged','--origin-header','unchanged','--labels',connectionLabel];
}
export function browserAddress(output,port) {
  const match=output.match(new RegExp('https://[a-z0-9-]+-'+port+'\\.[a-z0-9-]+\\.devtunnels\\.ms(?=/|\\s|$)','i'));
  return match?match[0]+'/':undefined;
}

function session(args,onMessage) {
  return new Promise((resolve,reject)=>{
    const child=spawn(cli,args,{shell:false,detached:false,stdio:onMessage?['inherit','pipe','pipe']:'inherit'});
    const stop=()=>{ if(child.exitCode===null)child.kill(); };
    process.once('exit',stop);
    process.once('SIGINT',stop);
    child.once('error',reject);
    child.once('close',code=>{
      process.off('exit',stop);
      process.off('SIGINT',stop);
      resolve(code);
    });
    if(onMessage) {
      for(const stream of [child.stdout,child.stderr]) {
        stream.setEncoding('utf8');
        stream.on('data',onMessage);
      }
    }
  });
}
async function ready() {
  const response=await fetch('https://localhost:3000/api/status',{headers:{'X-Isogrammer':'1'},signal:AbortSignal.timeout(8000),redirect:'error'});
  if(!response.ok)throw Error('本机助手未启动。');
  const {academicProvider,version}=await response.json();
  if(academicProvider!=='Ollama')throw Error('请先在 Windows 上配置 Ollama。');
  const list=await fetch('http://127.0.0.1:11434/api/tags',{signal:AbortSignal.timeout(5000),redirect:'error'});
  if(!list.ok||!(await list.json()).models?.length)throw Error('Windows 上未检测到已安装的模型。');
  console.log('Isogrammer Remote 1.2   ·   Mac Word   ·   Windows '+version+' 和 Ollama 已就绪');
}
async function start() {
  await ready();
  if(process.argv.includes('--check'))return;
  if(!process.stdin.isTTY)throw Error('请双击 Isogrammer Remote.cmd 在交互窗口中启动。');
  console.log('\nMac 只需浏览器。请让 Windows 保持开机、联网且不休眠。');
  console.log('本次试用使用 Microsoft Dev Tunnels，需两端登录同一 Microsoft 账号。');
  console.log('请求及译文经过微软转发。请勿输入敏感内容，请遵守所在机构的使用规定。');
  console.log('已启用 Mac Word、学术工作区和 PDF。文档操作在 Mac 执行，选中文本和审阅内容交给 Windows。');
  console.log('微软服务条款 https://aka.ms/devtunnels/tos');
  if(!process.argv.includes('--signed-in')) {
    const prompt=createInterface({input:process.stdin,output:process.stdout});
    let choice;
    try {choice=await prompt.question('\n输入 Y 并按回车，登录微软并临时开启远程网页。其他输入退出。  ');}
    finally {prompt.close();}
    if(choice?.trim().toLowerCase()!=='y')return;
    if(await session(['user','login','--use-browser-auth'])!==0)throw Error('未完成微软登录，远程功能未开启。');
  }
  const {code,server,listen}=createGateway();
  const port=await listen();
  try {
    console.log('\n本次配对码   '+code.match(/.{4}/g).join('-'));
    console.log('正在创建仅限当前账号的试用链接…');
    let buffer='',shown=false;
    const result=await session(hostingArgs(port),chunk=>{
      buffer=(buffer+chunk).slice(-8192);
      const url=browserAddress(buffer,port);
      if(!shown && url) {
        shown=true;
        console.log('\n  在 Mac 浏览器中打开\n  '+url);
        console.log('\n  配对码   '+code.match(/.{4}/g).join('-'));
        console.log('\n在 Mac 浏览器登录相同微软账号后配对，点“Mac Word 插件”下载安装包。');
        console.log('在 Mac 版设置中选择“连接 Windows”，再输入上面的配对码。请勿分享。');
        console.log('请保持本窗口打开。按 Ctrl+C 停止本次远程访问，下次启动会生成新链接和配对码。');
      }
      if(!shown || /error|failed|disconnected/i.test(chunk)) {
        process.stdout.write(chunk);
      }
    });
    if(result!==0&&!shown)throw Error('私有链接未建立，请检查网络或机构的 Dev Tunnels 访问策略。');
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

if(import.meta.main)start().catch(err=>{
  console.error(err.message==='fetch failed'?'请检查本机 HTTPS 服务、证书和 Ollama。':err.message);
  process.exitCode=1;
});
