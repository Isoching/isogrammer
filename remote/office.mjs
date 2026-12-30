import { createReadStream, existsSync, statSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { createRelease } from '../src/release.js';
import { allowedTool,readPayload } from '../src/remote-routes.js';

const staticFiles=new Set(['index.html','styles.css','app.js','analysis.js','document.js','word-annotations.js',
  'selection-tools.js','sentence-review.js','citations-ui.js','ui.js','review-diff.js','manuscript-checks.js',
  'tense-check.js','translation.js','translation-terms.js','updates.js','passage-context.js','manuscript-engine.js',
  'edit-intelligence.js','scientific-relations.js','edit-preferences.js','referee.js']);
const release=createRelease(staticFiles);
const macVersion='Isogrammer-'+release.info().version+'-macOS-';
const installerName=macVersion+(existsSync(new URL('../dist/'+macVersion+'Apple-Silicon-arm64.zip',import.meta.url))
  ? 'Apple-Silicon-arm64.zip' : 'universal.zip');
const installer=new URL('../dist/'+installerName,import.meta.url);
const hostApi='https://localhost:3000/api/';

export async function workspaceFile(path,res) {
  if(path==='/download/mac' && existsSync(installer)) {
    res.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':'attachment; filename="'+installerName+'"',
      'Content-Length':statSync(installer).size});
    await pipeline(createReadStream(installer),res);
    return true;
  }
  const name=path==='/workspace'?'index.html':path.slice(1);
  if(!staticFiles.has(name) || (name==='index.html' && path!=='/workspace')) return false;
  let body=release.asset(name);
  const type=name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html';
  if(name==='index.html') body=body.toString().replace('<html lang="en">','<html lang="en" data-remote-web>')
    .replace('<a href="/help.html"', '<a href="/"').replace('设置与帮助','返回远程助手').replace('Setup &amp; help','Remote desk');
  res.writeHead(200,{'Content-Type':type+'; charset=utf-8'});
  res.end(body);
  return true;
}

export function workspaceAPI(client,json) {
  let active=0;
  return async function handle(req,res,tool) {
    if(tool==='version' && req.method==='GET') return json(res,200,release.info());
    if(!allowedTool(req.method,tool))return json(res,404,{error:'不支持该远程操作。'});
    if(active>=6) return json(res,429,{error:'主机正在处理其他请求，请稍后重试。'});
    const data=req.method==='POST'?await readPayload(req):undefined;
    if(req.method==='POST'&&!data)return json(res,400,{error:'内容超长或格式有误。'});
    const controller=new AbortController();
    res.once('close',()=>controller.abort());
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(tool==='status'?9000:395000)]);
    const headers={'X-Isogrammer':'1'};
    active++;
    try {
      const status=await client(hostApi+'status',{headers,signal,redirect:'error'});
      if(!status.ok)throw Error();
      const state=await status.json();
      if(state.academicProvider!=='Ollama')return json(res,503,{error:'Windows 本机模型不可用，远程请求已停止。'});
      if(tool==='status') {
        return json(res,200,{...release.info(),remote:true,academicProvider:'Ollama',ai:true,
          detection:false,plagiarism:false,languageTool:false,usage:state.usage,corpus:state.corpus});
      }
      if (tool==='review')data.basicOnly=true;
      if (['passage-edit','sentence-review','generate'].includes(tool))data.expectedProvider='Ollama';
      const reply=await client(hostApi+tool,{method:'POST',headers:{...headers,'Content-Type':'application/json'},
        redirect:'error',signal,body:JSON.stringify(data)});
      const answer=await reply.json();
      if (!res.destroyed)json(res,reply.status,answer);
    } finally {active--;}
  };
}
