export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function requireText(value, name, max, allowEmpty = false) {
  if (typeof value !== 'string' || value.length > max || (!allowEmpty && !value.trim())) {
    throw new RequestError(400, `${name} must ${allowEmpty ? 'be text' : 'contain text'} with at most ${max.toLocaleString('en')} characters.`);
  }
  return value;
}

export async function upstream(url, options, label, timeout = 20000) {
  let response;
  const deadline = AbortSignal.timeout(timeout);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  try {
    response = await fetch(url, { ...options, redirect: 'error', signal });
  } catch {
    options.signal?.throwIfAborted();
    throw new RequestError(502, `Could not reach ${label}. Try again.`);
  }
  if (response.status === 429) throw new RequestError(503, `${label} has reached its rate limit. Try again later.`);
  if (response.status === 401 || response.status === 403) {
    throw new RequestError(502, `${label} rejected the configured credentials or access permissions.`);
  }
  return response;
}
