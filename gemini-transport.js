/* Stage3D remote AI transport. No keys, prompts, images or responses are persisted. */
(function installStage3DGemini(global) {
  'use strict';

  const GOOGLE_ORIGIN = 'https://generativelanguage.googleapis.com';
  const MAX_RESPONSE_BYTES = 512 * 1024;
  const MAX_RETRY_SECONDS = 366 * 24 * 60 * 60;

  class GeminiClientError extends Error {
    constructor(code, message, retryAfterSeconds = 0) {
      super(message);
      this.name = 'GeminiClientError';
      this.code = code;
      this.retryAfterSeconds = retryAfterSeconds;
      this.fallback = 'local';
    }
  }

  function normalizeProxyUrl(value) {
    if (typeof value !== 'string' || !value.trim()) return '';
    let url;
    try { url = new URL(value.trim()); } catch (_) {
      throw new GeminiClientError('INVALID_ENDPOINT', 'Use an HTTPS proxy URL without credentials, query parameters or a fragment.');
    }
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
        /[\u0000-\u0020\u007f\\]/.test(value.trim()) || value.includes('?') || value.includes('#')) {
      throw new GeminiClientError('INVALID_ENDPOINT', 'Use an HTTPS proxy URL without credentials, query parameters or a fragment.');
    }
    return url.href;
  }

  function validPersonalKey(value) {
    return typeof value === 'string' && /^[A-Za-z0-9_-]{16,256}$/.test(value);
  }

  function retrySeconds(header, bodyValue, now, minimum) {
    let seconds = 0;
    if (typeof header === 'string' && header.trim()) {
      if (/^\d+(?:\.\d+)?$/.test(header.trim())) seconds = Math.ceil(Number(header));
      else {
        const date = Date.parse(header);
        if (Number.isFinite(date)) seconds = Math.ceil((date - now) / 1000);
      }
    }
    if (typeof bodyValue === 'number' && Number.isFinite(bodyValue)) seconds = Math.max(seconds, Math.ceil(bodyValue));
    return Math.min(MAX_RETRY_SECONDS, Math.max(minimum, Number.isFinite(seconds) ? seconds : 0));
  }

  async function readBoundedBody(response, signal) {
    const declared = response.headers.get('Content-Length');
    if (declared && /^\d+$/.test(declared) && Number(declared) > MAX_RESPONSE_BYTES) {
      if (response.body) await response.body.cancel().catch(() => {});
      throw new GeminiClientError('INVALID_RESPONSE', 'The AI response was too large. Local tools remain available.');
    }
    if (!response.body) return '';
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let length = 0;
    let text = '';
    const cancel = () => { reader.cancel().catch(() => {}); };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      while (true) {
        if (signal.aborted) throw new GeminiClientError('REQUEST_CANCELLED', 'Remote request cancelled. Local tools remain available.');
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > MAX_RESPONSE_BYTES) {
          cancel();
          throw new GeminiClientError('INVALID_RESPONSE', 'The AI response was too large. Local tools remain available.');
        }
        text += decoder.decode(value, { stream: true });
      }
      return text + decoder.decode();
    } finally {
      signal.removeEventListener('abort', cancel);
      reader.releaseLock();
    }
  }

  class GeminiTransport {
    constructor({ fetchImpl, now, setTimer, clearTimer } = {}) {
      this.fetchImpl = fetchImpl || ((...args) => global.fetch(...args));
      this.now = now || (() => Date.now());
      this.setTimer = setTimer || ((fn, ms) => setTimeout(fn, ms));
      this.clearTimer = clearTimer || (id => clearTimeout(id));
      this.apiKey = '';
      this.proxyUrl = '';
      this.consented = false;
      this.verified = false;
      this.actualModel = '';
      this.pending = false;
      this.activeController = null;
      this.revision = 0;
      this.cooldowns = new Map();
    }

    configure({ apiKey = '', proxyUrl = '' } = {}) {
      if (apiKey && !validPersonalKey(apiKey)) {
        throw new GeminiClientError('INVALID_KEY', 'Enter a valid personal API key. It is kept only in this tab.');
      }
      const normalized = normalizeProxyUrl(proxyUrl);
      if (this.apiKey !== apiKey || this.proxyUrl !== normalized) {
        this.setConsent(false);
        this.apiKey = apiKey;
        this.proxyUrl = normalized;
      }
    }

    endpointId() {
      return this.apiKey ? GOOGLE_ORIGIN : this.proxyUrl;
    }

    setConsent(allowed) {
      this.revision += 1;
      this.consented = !!allowed && !!this.endpointId();
      this.verified = false;
      this.actualModel = '';
      if (this.activeController) this.activeController.abort();
    }

    state() {
      const endpoint = this.endpointId();
      const cooldownUntil = this.cooldowns.get(endpoint) || 0;
      const coolingDown = cooldownUntil > this.now();
      return {
        consented: this.consented,
        pending: this.pending,
        verified: this.verified,
        actualModel: this.actualModel,
        endpoint,
        coolingDown,
        cooldownUntil,
        available: !!endpoint && this.consented && !coolingDown
      };
    }

    async request({ model, prompt, images = [], jsonMode = true, timeoutMs = 15000 }) {
      const state = this.state();
      if (!state.consented || !state.endpoint) {
        throw new GeminiClientError('LOCAL_ONLY', 'Local mode is active. Enable remote processing in Gemini Settings to send prompts or images.');
      }
      if (state.coolingDown) {
        throw new GeminiClientError('LOCAL_PAUSED', 'Remote AI is paused. Local tools remain available.', Math.ceil((state.cooldownUntil - this.now()) / 1000));
      }
      if (this.pending) {
        throw new GeminiClientError('LOCAL_BUSY', 'Another remote request is running. This action will use local tools.');
      }
      if (typeof prompt !== 'string' || !prompt.trim() || !Array.isArray(images) || images.length > 2 ||
          images.some(image => image != null && typeof image !== 'string') ||
          typeof model !== 'string' || !/^[a-z0-9][a-z0-9.-]{0,79}$/.test(model)) {
        throw new GeminiClientError('INVALID_REQUEST', 'The AI request is invalid. Local tools remain available.');
      }

      const revision = this.revision;
      const direct = !!this.apiKey;
      const endpoint = state.endpoint;
      const parts = [{ text: prompt }];
      for (const data of images) if (data) parts.push({ inline_data: { mime_type: 'image/jpeg', data } });
      const generationConfig = { temperature: 0.25, ...(jsonMode ? { responseMimeType: 'application/json' } : {}) };
      if (direct) generationConfig.maxOutputTokens = 4096;
      const payload = { contents: [{ parts }], generationConfig };
      if (!direct) payload.model = model;
      const url = direct ? `${GOOGLE_ORIGIN}/v1beta/models/${encodeURIComponent(model)}:generateContent` : endpoint;
      const headers = { 'Content-Type': 'application/json' };
      if (direct) headers['x-goog-api-key'] = this.apiKey;
      const ctrl = new AbortController();
      this.activeController = ctrl;
      this.pending = true;
      let timedOut = false;
      const deadline = Number.isFinite(timeoutMs) ? Math.max(1, Math.min(timeoutMs, 30000)) : 15000;
      const timer = this.setTimer(() => { timedOut = true; ctrl.abort(); }, deadline);
      let abortListener;
      const aborted = new Promise((_, reject) => {
        abortListener = () => reject(new GeminiClientError(timedOut ? 'TIMEOUT' : 'REQUEST_CANCELLED',
          timedOut ? 'Remote AI timed out. Local tools remain available.' : 'Remote request cancelled. Local tools remain available.'));
        ctrl.signal.addEventListener('abort', abortListener, { once: true });
      });
      try {
        const operation = (async () => {
          const response = await this.fetchImpl(url, {
            method: 'POST', headers, body: JSON.stringify(payload), signal: ctrl.signal,
            credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error'
          });
          if (ctrl.signal.aborted) throw new GeminiClientError('REQUEST_CANCELLED', 'Remote request cancelled.');
          // Honor a quota header even when the error body subsequently stalls or is malformed.
          if (!response.ok) {
            const minimum = response.status === 429 ? 60 : (response.status >= 500 ? 30 : 60);
            const seconds = retrySeconds(response.headers.get('Retry-After'), undefined, this.now(), minimum);
            this.cooldowns.set(endpoint, Math.max(this.cooldowns.get(endpoint) || 0, this.now() + seconds * 1000));
          }
          const text = await readBoundedBody(response, ctrl.signal);
          if (ctrl.signal.aborted || revision !== this.revision) throw new GeminiClientError('REQUEST_CANCELLED', 'Remote request cancelled.');
          let data;
          try { data = JSON.parse(text); } catch (_) { data = null; }
          if (!response.ok) {
            const minimum = response.status === 429 ? 60 : (response.status >= 500 ? 30 : 60);
            const seconds = retrySeconds(response.headers.get('Retry-After'), data?.error?.retryAfterSeconds, this.now(), minimum);
            this.cooldowns.set(endpoint, this.now() + seconds * 1000);
            throw new GeminiClientError(response.status === 429 ? 'QUOTA_LIMITED' : 'REMOTE_UNAVAILABLE',
              response.status === 429 ? 'Remote AI quota is paused. Local tools remain available.' : 'Remote AI is unavailable. Local tools remain available.', seconds);
          }
          const candidate = data?.candidates?.[0];
          if (!candidate || !Array.isArray(candidate.content?.parts) ||
              (candidate.finishReason && candidate.finishReason !== 'STOP')) {
            throw new GeminiClientError('INVALID_RESPONSE', 'Remote AI did not return a complete result. Local tools remain available.');
          }
          const rawText = candidate.content.parts.filter(part => !part.thought && typeof part.text === 'string').map(part => part.text).join('');
          if (!rawText.trim()) throw new GeminiClientError('INVALID_RESPONSE', 'Remote AI returned no usable result. Local tools remain available.');
          let result = rawText;
          if (jsonMode) {
            try {
              result = JSON.parse(rawText.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim());
              if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error();
            } catch (_) {
              throw new GeminiClientError('INVALID_RESPONSE', 'Remote AI returned invalid studio data. Local tools remain available.');
            }
          }
          this.verified = true;
          const actualModel = response.headers.get('X-Stage3D-Model') || '';
          this.actualModel = /^[a-z0-9][a-z0-9.-]{0,79}$/.test(actualModel) ? actualModel : '';
          return result;
        })();
        return await Promise.race([operation, aborted]);
      } catch (error) {
        this.verified = false;
        if (error instanceof GeminiClientError) {
          if (error.code === 'TIMEOUT' || error.code === 'INVALID_RESPONSE') this.cooldowns.set(endpoint, Math.max(this.cooldowns.get(endpoint) || 0, this.now() + 15000));
          throw error;
        }
        this.cooldowns.set(endpoint, Math.max(this.cooldowns.get(endpoint) || 0, this.now() + 15000));
        throw new GeminiClientError('NETWORK_ERROR', 'Remote AI could not be reached. Local tools remain available.', 15);
      } finally {
        this.clearTimer(timer);
        ctrl.signal.removeEventListener('abort', abortListener);
        if (this.activeController === ctrl) {
          this.activeController = null;
          this.pending = false;
        }
      }
    }
  }

  global.Stage3DGemini = Object.freeze({ GeminiTransport, GeminiClientError, normalizeProxyUrl, validPersonalKey });
})(globalThis);
