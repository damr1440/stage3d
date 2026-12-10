/* HISTORICAL TEST FIXTURE ONLY — NEVER DEPLOY.
 * Exact original body at commit 2a8817f08b5063d354201f45f662a0f1683866cc,
 * with this label prepended. Executed only with network mocked in regression tests. */
/**
 * Stage3D Free Google Gemini Proxy (Cloudflare Worker — Free Tier: 100,000 req/day)
 *
 * How to give ALL visitors on https://damr1440.github.io/stage3d/ automatic
 * zero-key access to your free Google Gemini API key WITHOUT exposing your key in GitHub:
 *
 * 1. Get a free Gemini API key (no credit card): https://aistudio.google.com/apikey
 * 2. Create a free Cloudflare Worker at https://dash.cloudflare.com -> Workers & Pages -> Create
 * 3. Paste this file into the Worker editor and click Deploy
 * 4. Go to Worker Settings -> Variables and Secrets -> Add Secret:
 *      Name:  GEMINI_API_KEY
 *      Value: AIza... (your free Google AI Studio key)
 * 5. Copy your Worker URL (e.g. https://stage3d-gemini.yourname.workers.dev)
 *    and paste it into Stage3D -> Gemini AI -> Shared Free Proxy URL
 *    (or set DEFAULT_GEMINI_PROXY_URL in index.html so it works for every visitor automatically).
 */

const ALLOWED_ORIGINS = new Set([
  'https://damr1440.github.io',
  'http://localhost:8765',
  'http://127.0.0.1:8765'
]);

const ALLOWED_MODELS = new Set([
  'gemini-flash-lite-latest',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-flash-latest'
]);

// Simple in-memory per-IP burst limiter (20 requests / minute per isolate)
const buckets = new Map();
function allowIp(ip) {
  const now = Date.now();
  const entry = buckets.get(ip) || { count: 0, resetAt: now + 60_000 };
  if (now > entry.resetAt) {
    entry.count = 0;
    entry.resetAt = now + 60_000;
  }
  entry.count += 1;
  buckets.set(ip, entry);
  return entry.count <= 20;
}

function corsHeaders(origin) {
  const allow = ALLOWED_ORIGINS.has(origin) ? origin : 'https://damr1440.github.io';
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin'
  };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const headers = corsHeaders(origin);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers });
    }
    if (request.method !== 'POST') {
      return new Response(JSON.stringify({ error: 'Use POST' }), {
        status: 405,
        headers: { ...headers, 'Content-Type': 'application/json' }
      });
    }
    if (origin && !ALLOWED_ORIGINS.has(origin)) {
      return new Response(JSON.stringify({ error: 'Origin not allowed' }), {
        status: 403,
        headers: { ...headers, 'Content-Type': 'application/json' }
      });
    }
    if (!env.GEMINI_API_KEY) {
      return new Response(JSON.stringify({ error: 'GEMINI_API_KEY secret is not configured on this Worker' }), {
        status: 500,
        headers: { ...headers, 'Content-Type': 'application/json' }
      });
    }

    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (!allowIp(ip)) {
      return new Response(JSON.stringify({ error: 'Rate limit exceeded — try again in a minute' }), {
        status: 429,
        headers: { ...headers, 'Content-Type': 'application/json' }
      });
    }

    let payload;
    try {
      payload = await request.json();
    } catch {
      return new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
        status: 400,
        headers: { ...headers, 'Content-Type': 'application/json' }
      });
    }

    const model = ALLOWED_MODELS.has(payload?.model) ? payload.model : 'gemini-flash-lite-latest';
    const upstreamBody = {
      contents: payload.contents,
      generationConfig: payload.generationConfig || { temperature: 0.25 }
    };

    const upstreamUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
    const upstreamRes = await fetch(upstreamUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(upstreamBody)
    });

    const text = await upstreamRes.text();
    return new Response(text, {
      status: upstreamRes.status,
      headers: { ...headers, 'Content-Type': 'application/json' }
    });
  }
};
