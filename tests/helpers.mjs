/** Deterministic offline Durable Object storage double. No provider SDK or network. */
export class MemoryStorage {
  constructor(shared = { data: new Map(), alarm: null, queue: Promise.resolve() }) {
    this.shared = shared;
    this.fail = false;
    this.transactions = 0;
  }

  check() { if (this.fail) throw new Error('simulated storage unavailable'); }

  async get(key) {
    this.check();
    if (Array.isArray(key)) {
      return new Map(key.filter(k => this.shared.data.has(k)).map(k => [k, structuredClone(this.shared.data.get(k))]));
    }
    return structuredClone(this.shared.data.get(key));
  }

  async put(key, value) {
    this.check();
    const entries = typeof key === 'string' ? [[key, value]] : Object.entries(key);
    for (const [k, v] of entries) this.shared.data.set(k, structuredClone(v));
  }

  async delete(key) {
    this.check();
    if (Array.isArray(key)) return key.reduce((n, k) => n + Number(this.shared.data.delete(k)), 0);
    return this.shared.data.delete(key);
  }

  async list({ prefix = '', start, startAfter, end, limit = Infinity, reverse = false } = {}) {
    this.check();
    let keys = [...this.shared.data.keys()].sort().filter(k =>
      k.startsWith(prefix) && (start === undefined || k >= start) &&
      (startAfter === undefined || k > startAfter) && (end === undefined || k < end));
    if (reverse) keys.reverse();
    return new Map(keys.slice(0, limit).map(k => [k, structuredClone(this.shared.data.get(k))]));
  }

  async getAlarm() { this.check(); return this.shared.alarm; }
  async setAlarm(value) { this.check(); this.shared.alarm = Number(value); }
  async deleteAlarm() { this.check(); this.shared.alarm = null; }

  async transaction(callback) {
    this.check();
    this.transactions++;
    // Serialize transactional snapshots. The double models serializability and rollback,
    // but does not establish Cloudflare output-gate/retry/alarm runtime semantics.
    const previous = this.shared.queue;
    let unlock;
    this.shared.queue = new Promise(resolve => { unlock = resolve; });
    await previous;
    const draft = {
      data: structuredClone(this.shared.data),
      alarm: this.shared.alarm,
      queue: Promise.resolve()
    };
    const tx = new MemoryStorage(draft);
    try {
      this.check();
      const result = await callback(tx);
      this.check();
      this.shared.data = draft.data;
      this.shared.alarm = draft.alarm;
      return result;
    } finally { unlock(); }
  }

  snapshot() { return structuredClone([...this.shared.data.entries()]); }
}

export function deferred() {
  let resolve, reject;
  const promise = new Promise((ok, bad) => { resolve = ok; reject = bad; });
  return { promise, resolve, reject };
}

export const JPEG = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDMooor6Q8A/9k=';
export const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGO0qdjCwMDAxMDAwMDAAAAQkgFsJCpCJwAAAABJRU5ErkJggg==';

export function success(body = { ok: true }) {
  return Response.json({ candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(body) }] }, finishReason: 'STOP' }] });
}

export function payload(extra = {}) {
  return {
    model: 'gemini-flash-lite-latest',
    contents: [{ parts: [{ text: 'Return a room plan as JSON.' }] }],
    generationConfig: { temperature: 0.25, responseMimeType: 'application/json' },
    ...extra
  };
}

export function request(body = payload(), options = {}) {
  const headers = new Headers({
    Origin: 'https://damr1440.github.io',
    'Content-Type': 'application/json',
    'CF-Connecting-IP': '203.0.113.7'
  });
  for (const [name, value] of Object.entries(options.headers || {})) {
    if (value === null) headers.delete(name); else headers.set(name, value);
  }
  const init = { method: options.method || 'POST', headers };
  if (!['GET', 'HEAD', 'OPTIONS'].includes(init.method)) {
    init.body = typeof body === 'string' || body instanceof ReadableStream ? body : JSON.stringify(body);
    if (body instanceof ReadableStream) init.duplex = 'half';
  }
  return new Request(options.url || 'https://proposal.example/generate', init);
}

export function makeQuotaNamespace(QuotaClass, env, storage = new MemoryStorage()) {
  let instance;
  const pending = [];
  const state = {
    storage,
    waitUntil(promise) { pending.push(Promise.resolve(promise)); },
    blockConcurrencyWhile(callback) { return callback(); },
    id: { toString: () => 'test-only-singleton' }
  };
  const names = [], requests = [];
  const namespace = {
    idFromName(name) { names.push(name); return name; },
    get(id) {
      return {
        async fetch(input, init) {
          const req = input instanceof Request ? input : new Request(input, init);
          requests.push({ id, url: req.url, body: await req.clone().text() });
          instance ||= new QuotaClass(state, env);
          return instance.fetch(req);
        }
      };
    }
  };
  return {
    namespace, storage, names, requests,
    restart() { instance = undefined; },
    async alarm() {
      instance ||= new QuotaClass(state, env);
      storage.shared.alarm = null; // Fired alarms are no longer pending.
      await instance.alarm();
    },
    async drain() { await Promise.allSettled(pending.splice(0)); },
    get instance() { return instance; }
  };
}
