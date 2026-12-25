export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function json(data, { status = 200, headers = {} } = {}) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

// Turns thrown HttpErrors into JSON responses and hides anything unexpected.
export function handler(fn) {
  return async (request) => {
    try {
      return await fn(request);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, { status: e.status });
      console.error(e);
      return json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
    }
  };
}

export const query = (request) => new URL(request.url, 'http://localhost').searchParams;

// Browsers always send Origin on POST, so a mismatch means a cross-site request.
export async function readJson(request) {
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
  if (origin && URL.parse(origin)?.host !== host) throw new HttpError(403, 'Cross-site request refused.');
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw new HttpError(415, 'Expected JSON.');
  let body;
  try { body = await request.json(); } catch { throw new HttpError(400, 'Invalid JSON.'); }
  if (!body || typeof body !== 'object') throw new HttpError(400, 'Invalid JSON.');
  return body;
}
