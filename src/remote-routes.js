// Explicitly list the operations shared by the paired client and Windows host.
// Never turn an incoming URL into an arbitrary localhost request.
const post = new Set(['desktop','review','academic-corpus','citation-finder','academic-review',
  'sentence-review','ai-review','rewrite','passage-edit','generate','citations/lookup','citations/format']);
export const connectionLabel='isogrammer-word-v1';
export function allowedTool(method,name) {
  return method==='GET' ? name==='status' : method==='POST' && post.has(name);
}
export const maximumBody=1024*1024;

export async function readPayload(req,limit=maximumBody) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type']??'')) return;
  let length=0;
  const chunks=[];
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    if ((length+=chunk.length)>limit) { req.resume();return; }
    chunks.push(chunk);
  }
  try {
    const data=JSON.parse(Buffer.concat(chunks).toString());
    if (data && typeof data==='object' && !Array.isArray(data)) return data;
  } catch { /* The caller reports malformed input. */ }
}
