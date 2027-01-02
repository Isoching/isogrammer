import {sentences,words} from '../public/analysis.js';
import {scientificTokensPreserved} from './academic-review.js';
import {markTechnicalTerms} from './chemical-library.js';
import {safeRevision} from './desktop.js';
import {generatePair} from './chem-runtime.js';
import {RequestError} from './errors.js';

const quantity=/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻₊₋]+|[₀-₉]+|[<>≠≤≥≈~±%°]|(?<!\w)[+−-](?=\s*(?:\d|\.\d))|[eE][+−-](?=\d)|\^\s*[+−-]?\d+|\d+(?:[.,]\d+)*(?:\s*(?:[yzafpnµμumcdhkMGT]?(?:mol|bar|Pa|Hz|[Ll]|[gmsJKWAVNF])|°[FC]|ppm|ppb|min|hr|h|%|Barrer|GPU)(?:\s*[/·]\s*(?:[A-Za-zµμ]+|°[FC]))*(?![A-Za-zµμ]))?/gu;
const identifiers=/\b(?:[A-Z][a-z]?\d*){2,}\b|\b[A-Z]\w*\d\w*\b|\b(?:pH|mL|kPa|bar|kbar|Pa|MPa|ppm|ppb|mol|mmol|g|mg|kg|cm|mm|min|Barrer)\b/g;
const claims=/\b(?:no|not|non|never|cannot|neither|without|only|rarely|may|might|could|likely|possibly|potentially|must|estimated|assumed|approximately|up to|at least|at most|more|less|higher|lower|before|after|twice|once|thrice|one|two|three|four|five|six|seven|eight|nine|ten|significant(?:ly)?|low-cost|cost-effective|effects?|impacts?|we|our|I|my)\b|n['’]t\b/gi;
const relations=[
  /\b(?:increas(?:e|ed|ing|es)|rises?|rose|risen|rising|grew|climbed|went up)\b/gi,
  /\b(?:decreas(?:e|ed|ing|es)|reduces?|reduced|fell|fallen|falling|declined|dropped)\b/gi,
  /\b(?:caused?|causes|induced|resulted in|led to|leads to|drove|triggered)\b/gi,
  /\b(?:sustained|persisted|remained|maintained|throughout|continuously|constant)\b/gi,
  /\b(?:correlated|associated|correlation|association|linked)\b/gi,
  /\b(?:to|aimed at)\s+(?:increas(?:e|ing)|decreas(?:e|ing)|improve|reduce|raise|lower|enhance|prevent|determine|investigate|measure)\b/gi
];
const roles=/\b(?:sample|specimen|group|run|tank|reactor|batch|test|membrane|column)\s+(?:[A-Z]\d*|\d+[A-Z]?)\b|\b(?:inlet|outlet|upstream|downstream)\b/g;
const extent=/\b(?:increas(?:e[ds]?|ing)|decreas(?:e[ds]?|ing)|rose|rises?|fell|falling|drop(?:ped|s)?|declined|reduced|grew)\s+(by|to|from)\s+(?=[±+−-]?\d)/gi;
const signature=(s,p)=>JSON.stringify(s.match(p)??[]);
const count=(s,t)=>s.split(t).length-1;
function marked(s) {
  const found=[];
  markTechnicalTerms(s,(i,n)=>found.push(s.slice(i,n).toLowerCase()));
  return JSON.stringify(found.sort());
}
function swapped(a,b){
  const pivot=/\b(?:caused|causes|triggered|induced|not|never)\b/gi;
  function anchors(text) {
    return new Set((text.toLowerCase().match(/[a-z][a-z0-9-]+/g)??[]).filter(t=>
      !/^(?:the|and|did|was|were|does|have|had|would|will|by|that|this|with|without|in|of|but|for|are|an|to|is|as|be|has|or|only)$/.test(t)));
  }
  for(const word of new Set(a.toLowerCase().match(pivot)??[])){
    const split=new RegExp('\\b'+word+'\\b','i');
    const sides=s=>{
      let [left,right]=s.split(split);
      if(!right)return [];
      if(!['not','never'].includes(word)&&/^\s+by\b/i.test(right))[left,right]=[right,left];
      return [anchors(left),anchors(right)];
    };
    const [x,y]=sides(a),[u,v]=sides(b);
    if(x&&u&&[...x].some(t=>!y.has(t)&&v.has(t)&&!u.has(t))&&[...y].some(t=>!x.has(t)&&u.has(t)&&!v.has(t)))return true;
  }
  return false;
}
export function rejectedReason(source,candidate,terms=[],locks=[]){
  if(candidate===source)return '';
  if(!candidate||/[\u0000-\u001f\u007f]|<\||<\/?think>|^\s*(?:polish(?:ed)?|answer|revision|edited|output|corrected|revised|rewrite|translation)(?: text)?\s*[:：]|^\s*[\x60#]/iu.test(candidate) ||
    candidate.length>source.length*1.55+12||sentences(candidate).length!==1||
    (/[.!?]$/.test(source)&&!/[.!?]$/.test(candidate)))return 'format';
  const src=new Set(words(source).map(t=>t.text.toLowerCase()));
  const dst=words(candidate).map(t=>t.text.toLowerCase());
  if(dst.filter(t=>src.has(t)).length<Math.min(src.size,dst.length)*.48 ||
     dst.length<words(source).length*.35 || /[\p{Script=Han}\p{Script=Cyrillic}]/u.test(candidate))return 'language';
  if(locks.some(t=>count(candidate,t)!==count(source,t)))return 'locked';
  if(signature(source,quantity)!==signature(candidate,quantity))return 'number';
  if(signature(source,identifiers)!==signature(candidate,identifiers)||marked(source)!==marked(candidate))return 'term';
  if(signature(source.toLowerCase(),claims)!==signature(candidate.toLowerCase(),claims))return 'claim';
  if((/\d/.test(source)&&signature(source,roles)!==signature(candidate,roles))||
      signature(source.toLowerCase(),extent)!==signature(candidate.toLowerCase(),extent)||
      relations.some(p=>(source.match(p)??[]).length!==(candidate.match(p)??[]).length)||swapped(source,candidate))return 'relation';
  if(!safeRevision(source,candidate)||!scientificTokensPreserved(source,candidate,terms,locks,false))return 'science';
  return '';
}

export async function compareChemistry({text,lockedTerms=[]},terms=[],signal,run=generatePair){
  if(typeof text!=='string'||text.length>800||/[\u0000-\u001f\u007f]|<\||\p{Script=Han}/u.test(text)||
    !/[A-Za-z]{2}/.test(text)||sentences(text.trim()).length!==1)
    throw new RequestError(400,'对照试用仅支持单句英文，最多 800 字符。');
  const source=text.trim();
  if(!Array.isArray(lockedTerms)||lockedTerms.length>12||lockedTerms.some(t=>typeof t!=='string'||!t.trim()||t.length>80||!source.includes(t)))
    throw new RequestError(400,'请使用原文中完全匹配的术语，最多 12 个，每个不超过 80 字符。');
  signal?.throwIfAborted();
  const [base,tuned]=await run(source,signal);
  signal?.throwIfAborted();
  const candidates=[base,tuned].map((text,i)=>{
    const model=i?'tuned':'base';
    const reason=rejectedReason(source,text,terms,lockedTerms);
    const change=!reason&&source!==text;
    // Do not expose rejected output through the API or insert it into any document.
    return {model,reason,change,result:change?text:source};
  });
  return {candidates,route:'chem-compare',reviewScience:true};
}
