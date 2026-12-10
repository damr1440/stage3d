// Cloudflare treats every entry-module export as a handler or class.
// Keep test helpers in the implementation module, outside the deployment surface.
export { default, GeminiQuota } from './gemini-proxy-worker.js';
