import { readFileSync } from 'node:fs';

function load(name) {
  return JSON.parse(readFileSync(new URL('../data/chemical-'+name+'.json',import.meta.url),'utf8'));
}
const index=load('index');
export const chemicalTerms=load('terms').terms;
export const chemicalPatterns=load('patterns').patterns;
const normalize=text=>text.normalize('NFKC').toLowerCase().replace(/[\s‐‑–-]+/gu,' ').trim();
const escape=text=>text.replace(/[.*+?^$()|[\]{}\\]/g,'\\$&');

// Look up spellings, never definition text, when matching the manuscript.
// Match abbreviations in their written case: e.g. "tea" is not "TEA".
function matcher(phrase,flags='') {
  const literal=escape(phrase).replace(/[- ]+/g,'[ ‐‑–-]+');
  const short=/^[A-Z0-9-]{2,8}$/.test(phrase);
  return new RegExp('(?<![\\p{L}\\p{N}])'+literal+'(?![\\p{L}\\p{N}])',flags+(short?'u':'iu'));
}

const english=name=>!/\p{Script=Han}/u.test(name);
// ChEBI covers chemical entities. Process vocabulary such as "retentate"
// must also be protected, including when proofreading without an AI model.
const spellingForms=[...new Set([
  ...Object.entries(index.terms).flatMap(([label,[, ...aliases]])=>[label,...aliases]),
  ...chemicalTerms.flatMap(term=>[term.label,...(term.aliases??[])]),
  ...index.spelling
])].filter(english).map(name=>matcher(name,'g'));

export function markTechnicalTerms(text,mark){
  for(const form of spellingForms){
    for(const m of text.matchAll(form))mark(m.index,m.index+m[0].length);
  }
}

export function languageIndex(terms, patterns, language) {
  const termData=new Map(chemicalTerms.map(item=>[item.label,item]));
  const patternData=new Map([...language.patterns,...chemicalPatterns].map(item=>[item.heading,item]));
  const meta=new Map();
  for(const entry of terms){
    const data=termData.get(entry.heading);
    const [zh,...aliases]=index.terms[entry.heading]??[data?.zh,...(data?.aliases??[])];
    if(!zh)throw new Error('Missing term label: '+entry.heading);
    const names=[entry.heading,...aliases];
    const match=names.filter(english).map(name=>matcher(name));
    meta.set(entry.id,{zh,aliases,match,labels:names.map(normalize)});
  }
  const names=new Map(terms.map(entry=>[entry.heading,entry]));
  for(const entry of patterns){
    const data=patternData.get(entry.heading);
    const [zh,...associated]=index.patterns[entry.heading]??[data?.zh];
    const tags=[...new Set([...associated,...(data?.terms??[])])];
    if(!zh||tags.some(key=>!names.has(key)))throw new Error('Invalid sentence pattern: '+entry.heading);
    meta.set(entry.id,{zh,tags,labels:[normalize(entry.heading)]});
  }

  function searchScore(entry,query,keys){
    const data=meta.get(entry.id);
    if(!keys.length)return 0;
    if(data?.labels.includes(query)||data?.zh===query)return 100;
    const heading=normalize(entry.heading+' '+(data?.zh??''));
    const tags=(data?.tags??[]).map(label=>{
      const details=meta.get(names.get(label).id);
      return [details.zh,...details.labels].join(' ');
    }).join(' ');
    const text=normalize([heading,tags,entry.group_name,entry.note,entry.example,...(data?.aliases??[])].join(' '));
    if(!keys.every(key=>text.includes(key)))return -1;
    return heading.includes(query)?15:tags.includes(query)?10:1;
  }

  function matches(text,allForms=false){
    const hits=[];
    for(const entry of terms){
      const forms=meta.get(entry.id).match;
      let first;
      for(const re of forms){
        const m=re.exec(text);
        if(!m)continue;
        if(allForms)hits.push({entry,surface:m[0],at:m.index});
        else if(!first||m.index<first.index)first=m;
      }
      if(first)hits.push({entry,surface:first[0],at:first.index});
    }
    return hits.sort((a,b)=>a.at-b.at||b.surface.length-a.surface.length);
  }

  function rankPatterns(section,matched){
    const scores=new Map();
    for(const p of patterns){
      if(section&&section!=='unknown'&&section!=='auto'&&p.group_name!==section)continue;
      let score=0;
      for(const term of meta.get(p.id).tags){
        if(!matched.has(term))continue;
        score+=2;
        if(normalize(p.heading).includes(normalize(term)))score+=2;
        if(normalize(p.example).includes(normalize(term)))score++;
      }
      scores.set(p,score);
    }
    return [...scores.keys()].sort((a,b)=>scores.get(b)-scores.get(a));
  }

  return {
    details(entry){
      const item=meta.get(entry.id);
      if(!item)return {};
      return {zh:item.zh,aliases:item.aliases,topics:item.tags};
    },
    search(entries,text){
      const query=normalize(text), keys=query.split(' ').filter(Boolean);
      return entries.map(entry=>({entry,score:searchScore(entry,query,keys)}))
        .filter(item=>item.score>=0).sort((a,b)=>b.score-a.score).map(item=>item.entry);
    },
    protectedTerms(text){
      return [...new Set(matches(text,true).map(hit=>hit.surface))].slice(0,16);
    },
    recommendations(text,section){
      const hits=matches(text);
      const matched=new Set(hits.map(hit=>hit.entry.heading));
      const examples=rankPatterns(section,matched).filter(entry=>
        meta.get(entry.id).tags.some(label=>matched.has(label)));
      return {hits,examples};
    },
    rankPatterns
  };
}
