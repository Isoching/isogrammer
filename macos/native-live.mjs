// Only the signed-in user's foreground, explicitly selected macOS editor can
// start this channel. The launcher stops it on focus change and never types.
const sensitive = /(?:\b(?:pass(?:word|code)?|secret|token|login|auth(?:entication)?|otp|pin|verification code|credit card|api[_ -]?key)\b|(?:\d[ -]?){9}|验证码|密码|密钥|口令|[\w.+-]+@[\w.-]+\.\w+|\bhttps?:\/\/|\b(?:sk-|ghp_|github_pat_)\w+)/i;
const eligible = text => text.length >= 10 && text.length <= 500 &&
  /[a-z]{2,}\s+[a-z]/i.test(text) && !sensitive.test(text) &&
  !/[\u0000-\u001f\u007f\ufffd]/u.test(text);

export function nativeLive(origin, send, request=fetch) {
  const url = new URL(origin);
  if(url.protocol!=='http:' || url.hostname!=='127.0.0.1' || !url.port || url.origin!==origin)
    throw new Error('Live suggestions require a loopback worker.');
  let current, timer, lastStarted=0, closed=false;
  const cancel=()=>{
    clearTimeout(timer);
    current?.abort();
    current=undefined;
  };
  const reply=(id,kind,text='')=>{
    if(!closed)send(['suggest',id,kind,Buffer.from(text).toString('base64')].join(' '));
  };
  async function run(id,text,controller) {
    if(current!==controller || closed)return;
    lastStarted=Date.now();
    let kind='unavailable', edit='';
    try {
      const response=await request(origin+'/api/desktop',{
        method:'POST',redirect:'error',
        headers:{'X-Isogrammer':'1','Content-Type':'application/json',Origin:origin},
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(40000)]),
        body:JSON.stringify({action:'polish',live:true,localOnly:true,text,scene:'general'})
      });
      if(response.ok){
        const {result}=await response.json();
        kind='unchanged';
        if(typeof result==='string' && result.trim() && result.trim()!==text &&
           result.length<=750 && !/[\u0000-\u001f\u007f]/u.test(result) && !sensitive.test(result)) {
          kind='edit'; edit=result.trim();
        }
      } else if (response.status===422)kind='unchanged';
    } catch { /* Failing closed never invokes a cloud or remote fallback. */ }
    if(current!==controller || closed)return;
    current=undefined;
    reply(id,kind,edit);
  }
  return {
    handle(line){
      if(line==='live-stop'){cancel();return true;}
      if(!line.startsWith('live '))return false;
      cancel();
      if(closed)return true;
      const match=/^live ([0-9]{1,18}) ([a-zA-Z0-9+/]{1,2000}={0,2})$/.exec(line);
      if(!match)return true;
      const [,id,encoded]=match;
      const text=Buffer.from(encoded,'base64').toString('utf8').trim();
      if(!eligible(text)){reply(id,'skip');return true;}
      const controller=current=new AbortController();
      const delay=Math.max(0,2500-(Date.now()-lastStarted));
      timer=setTimeout(()=>void run(id,text,controller),delay);
      timer.unref();
      return true;
    },
    close(){closed=true;cancel();}
  };
}
