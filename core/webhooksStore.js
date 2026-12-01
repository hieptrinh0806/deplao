// core/webhooksStore.js — Luu webhook va secret, tuan tu hoa thao tac file.
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { DATA_DIR } from '../lib/config.js';
import { readJson, writeJsonAtomic } from '../lib/jsonStore.js';
import { assertPublicHttpUrl } from '../lib/urlGuard.js';

const WEBHOOKS_FILE = path.join(DATA_DIR, 'webhooks.json');
let pending = Promise.resolve();
function locked(fn) {
  const result = pending.then(fn);
  pending = result.catch(() => {});
  return result;
}
async function read() {
  const value = await readJson(WEBHOOKS_FILE, {});
  const all = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  let changed = false;
  for (const hooks of Object.values(all)) for (const hook of hooks) {
    if (!hook.secret) { hook.secret = randomBytes(32).toString('hex'); changed = true; }
  }
  if (changed) await writeJsonAtomic(WEBHOOKS_FILE, all);
  return all;
}
export function loadWebhooks() { return locked(read); }
export async function getWebhooks(ownId) { return (await loadWebhooks())[String(ownId)] || []; }
export const maskSecret = (secret) => secret ? `••••${secret.slice(-4)}` : '';
export const publicWebhooks = (hooks) => hooks.map((hook) => ({ ...hook, secret: maskSecret(hook.secret) }));

// Ket qua chi lo secret cua hook vua tao; cap nhat giu nguyen secret.
export async function setWebhook(ownId, { url, settings = {}, pullMode = false }) {
  await assertPublicHttpUrl(url);
  return locked(async () => {
    const all = await read();
    const hooks = all[String(ownId)] ||= [];
    const existing = hooks.find((w) => w.url === url);
    if (existing) { existing.settings = settings; existing.pullMode = !!pullMode; }
    else hooks.push({ url, settings, pullMode: !!pullMode, secret: randomBytes(32).toString('hex') });
    await writeJsonAtomic(WEBHOOKS_FILE, all);
    return hooks.map((hook) => ({ ...hook, secret: !existing && hook.url === url ? hook.secret : maskSecret(hook.secret) }));
  });
}
export function rotateWebhook(ownId, url) {
  return locked(async () => {
    const all = await read();
    const hook = (all[String(ownId)] || []).find((w) => w.url === url);
    if (!hook) return null;
    hook.secret = randomBytes(32).toString('hex');
    await writeJsonAtomic(WEBHOOKS_FILE, all);
    return hook.secret;
  });
}
export function deleteWebhook(ownId, url) {
  return locked(async () => {
    const all = await read();
    if (all[String(ownId)]) all[String(ownId)] = all[String(ownId)].filter((w) => w.url !== url);
    await writeJsonAtomic(WEBHOOKS_FILE, all);
  });
}
export async function dispatchEvent(ownId, event, data) {
  const { postWebhook } = await import('../lib/helpers.js');
  const hooks = await getWebhooks(ownId);
  const payload = { event, ownId, data, ts: Date.now() };
  await Promise.allSettled(hooks.filter((h) => !h.pullMode).map((h) => postWebhook(h.url, payload, { secret: h.secret })));
}
