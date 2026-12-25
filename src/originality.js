import { randomUUID, randomBytes, timingSafeEqual } from 'node:crypto';
import { RequestError, upstream } from './errors.js';

export function createOriginality({ email, apiKey, webhookOrigin, sandbox }, store) {
  const available = Boolean(email && apiKey);
  let token;
  let expires = 0;
  let login;

  async function accessToken() {
    if (!available) throw new RequestError(503, 'Set COPYLEAKS_EMAIL and COPYLEAKS_API_KEY in .env to use cloud originality checks.');
    if (Date.now() < expires && token) return token;
    if (!login) {
      login = (async () => {
        const response = await upstream('https://id.copyleaks.com/v3/account/login/api', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, key: apiKey })
        }, 'Copyleaks');
        if (!response.ok) throw new RequestError(502, 'Copyleaks sign-in failed. Check the API credentials.');
        const data = await response.json();
        if (!data.access_token) throw new RequestError(502, 'Copyleaks did not return an access token.');
        expires = (Date.parse(data['.expires']) || Date.now() + 3600000) - 60000;
        token = data.access_token;
        return token;
      })().finally(() => { login = null; });
    }
    return login;
  }

  async function send(path, method, body, timeout) {
    const credentials = await accessToken();
    try {
      const response = await upstream(`https://api.copyleaks.com${path}`, {
        method, headers: { Authorization: `Bearer ${credentials}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body)
      }, 'Copyleaks', timeout);
      if (response.status === 402) throw new RequestError(502, 'The Copyleaks account has insufficient credits.');
      if (!response.ok) throw new RequestError(502, 'Copyleaks rejected the scan. Check the text, service configuration, and available credits.');
      return response;
    } catch (error) {
      if (error.message.includes('rejected the configured credentials')) expires = 0;
      throw error;
    }
  }

  return {
    detectionAvailable: available,
    plagiarismAvailable: available && Boolean(webhookOrigin),
    sandbox,
    async detect(text) {
      if (Array.from(text.trim()).length < 255) throw new RequestError(400, 'Select at least 255 characters for AI text detection.');
      const response = await send(`/v2/writer-detector/${randomUUID()}/check`, 'POST', { text, sandbox }, 45000);
      const data = await response.json();
      if (typeof data.summary?.ai !== 'number' || data.summary.ai < 0 || data.summary.ai > 1) {
        throw new RequestError(502, 'Copyleaks did not return an AI classification.');
      }
      const passages = (data.results ?? []).filter(item => item.classification === 2).flatMap(item =>
        (item.matches ?? []).flatMap(match => {
          const { starts = [], lengths = [] } = match.text?.chars ?? {};
          return starts.flatMap((start, i) => Number.isInteger(start) && start >= 0 && Number.isInteger(lengths[i]) &&
            lengths[i] > 0 && start + lengths[i] <= text.length ? [text.slice(start, start + Math.min(lengths[i], 400))] : []);
        })).slice(0, 12);
      return { aiShare: data.summary.ai, model: data.modelVersion, passages, sandbox };
    },
    async submit(text, crossCheck) {
      if (!webhookOrigin) throw new RequestError(503, 'Set COPYLEAKS_WEBHOOK_ORIGIN to receive internet scan results.');
      if (!available) await accessToken();
      const id = randomUUID();
      const secret = randomBytes(32).toString('hex');
      store.startScan(id, secret, sandbox);
      try {
        await send(`/v3/scans/submit/file/${id}`, 'PUT', { base64: Buffer.from(text).toString('base64'), filename: 'document.txt',
          properties: { sandbox, expiration: 24,
            webhooks: { status: `${webhookOrigin}/hooks/copyleaks/${id}/{STATUS}`, statusHeaders: [['X-Isogrammer-Hook', secret]] },
            scanning: { internet: true, copyleaksDb: { includeMySubmissions: false, includeOthersSubmissions: false } },
            indexing: { copyleaksDb: false }, exclude: { quotes: true, citations: true, references: true },
            aiGeneratedText: { detect: false }, ...(crossCheck ? { references: { crossCheck: true } } : {})
          }
        });
      } catch (error) {
        store.finishScan(id, 'error', { message: error.message });
        throw error;
      }
      return { id, status: 'pending', sandbox };
    },
    status(id) {
      const scan = store.getScan(id);
      if (!scan) throw new RequestError(404, 'The scan could not be found.');
      return { status: scan.status, sandbox: Boolean(scan.sandbox), report: scan.report ? JSON.parse(scan.report) : null };
    },
    verifyHook(id, secret) {
      const scan = store.getScan(id);
      if (!scan || typeof secret !== 'string' || !/^[a-f0-9]{64}$/.test(secret) ||
          !timingSafeEqual(Buffer.from(secret), Buffer.from(scan.secret))) throw new RequestError(404, 'Not found.');
    },
    handleHook(id, status, body) {
      if (status === 'error') return store.finishScan(id, 'error', { message: 'Copyleaks could not complete the scan.' });
      if (status !== 'completed') return;
      const score = body.results?.score?.aggregatedScore;
      if (body.scannedDocument?.scanId !== id || typeof score !== 'number' || score < 0 || score > 100) {
        throw new RequestError(400, 'Invalid scan result.');
      }
      const results = (Array.isArray(body.results.internet) ? body.results.internet : []).slice(0, 50).map(item => ({
        name: String(item.title || item.url || 'Web source').slice(0, 300), url: item.url ?? item.metadata?.canonicalUrl,
        matchedWords: item.matchedWords, introduction: String(item.introduction || '').slice(0, 500)
      }));
      const crossCheck = body.referencesValidation?.citationsCrossCheck?.summary;
      const values = [crossCheck?.citations?.notMatched, crossCheck?.references?.notCited, crossCheck?.citations?.needsReview];
      const citations = values.every(Number.isFinite) ? { unmatched: values[0], unused: values[1], needsReview: values[2] } : null;
      store.finishScan(id, 'completed', { score, totalWords: body.scannedDocument.totalWords, results, citations });
    }
  };
}
