// core/webhooksStore.js — Doc/ghi zalo_data/webhooks.json { ownId: [{url,settings,pullMode}] }.
import path from 'node:path';
import { DATA_DIR } from '../lib/config.js';
import { readJson, writeJsonAtomic } from '../lib/jsonStore.js';
import { assertPublicHttpUrl } from '../lib/urlGuard.js';

const WEBHOOKS_FILE = path.join(DATA_DIR, 'webhooks.json');

export async function loadWebhooks() {
  const w = await readJson(WEBHOOKS_FILE, {});
  return w && typeof w === 'object' ? w : {};
}

export async function getWebhooks(ownId) {
  const all = await loadWebhooks();
  return all[String(ownId)] || [];
}

// Them webhook: URL phai qua urlGuard ngay luc luu.
export async function setWebhook(ownId, { url, settings = {}, pullMode = false }) {
  await assertPublicHttpUrl(url); // nem loi neu SSRF/scheme sai
  const all = await loadWebhooks();
  const key = String(ownId);
  all[key] = all[key] || [];
  const existing = all[key].find((w) => w.url === url);
  if (existing) { existing.settings = settings; existing.pullMode = !!pullMode; }
  else all[key].push({ url, settings, pullMode: !!pullMode });
  await writeJsonAtomic(WEBHOOKS_FILE, all);
  return all[key];
}

export async function deleteWebhook(ownId, url) {
  const all = await loadWebhooks();
  const key = String(ownId);
  if (all[key]) all[key] = all[key].filter((w) => w.url !== url);
  await writeJsonAtomic(WEBHOOKS_FILE, all);
}

// Dispatch su kien toi moi webhook cua ownId (khong pullMode).
export async function dispatchEvent(ownId, event, data) {
  const { postWebhook } = await import('../lib/helpers.js');
  const hooks = await getWebhooks(ownId);
  for (const h of hooks) {
    if (h.pullMode) continue;
    await postWebhook(h.url, { event, ownId, data, ts: Date.now() });
  }
}
