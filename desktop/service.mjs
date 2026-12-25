// Only the packaged Windows launcher starts this loopback worker.
import {startMac} from '../macos/main.mjs';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile} from 'node:fs/promises';
import {X509Certificate} from 'node:crypto';
import {createInterface} from 'node:readline';

const exec=promisify(execFile);
export async function startWindows({root,launcher,request,wordPort,open}){
  const invoke=option=>exec(launcher,[option],{timeout:180000,windowsHide:option==='--prepare-word'});
  const windows={
    root,
    async keys(generate){
      if(generate)await invoke('--prepare-word');
      const cert=await readFile(join(root,'Isogrammer-localhost.cer'));
      if(Date.parse(new X509Certificate(cert).validTo)<=Date.now())throw Error('Expired local certificate');
      return {cert:new X509Certificate(cert).toString(),key:await readFile(join(root,'localhost.key'))};
    },
    register:()=>invoke('--register-word')
  };
  return startMac({windows,request,wordPort,port:0,open:open||(()=>{void invoke('--extension').catch(()=>{});})});
}

if(import.meta.main){
  const root=join(process.env.LOCALAPPDATA,'Isogrammer','Profile');
  const app=await startWindows({root,launcher:process.argv[2]});
  const pipe=createInterface({input:process.stdin});
  pipe.once('close',()=>{app.close();process.exit(0);});
  const s=await (await fetch(app.origin+'/api/mac/status',{headers:{'X-Isogrammer':'1'}})).json();
  process.stdout.write(new URL(app.origin).port+' '+(s.main?'ready':'setup')+'\n');
}
