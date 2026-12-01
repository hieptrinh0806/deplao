// lib/helpers.js — Tien ich tai media, chuan hoa anh, xoa temp, goi webhook (deu qua urlGuard).
import fs from 'node:fs/promises';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';
import sharp from 'sharp';
import { assertPublicHttpUrl } from './urlGuard.js';
import { TMP_DIR, config } from './config.js';
import { log } from './logStore.js';

await fs.mkdir(TMP_DIR, { recursive: true }).catch(() => {});

// Tai URL public ve file tam. Chan SSRF, gioi han byte, khong follow redirect.
export async function downloadToTemp(rawUrl, { maxBytes = config.maxUploadBytes } = {}) {
  const { url } = await assertPublicHttpUrl(rawUrl);
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`Tải media lỗi HTTP ${res.status}`);
  const len = Number(res.headers.get('content-length') || 0);
  if (len && len > maxBytes) throw new Error('Tệp vượt quá giới hạn kích thước');

  const ext = path.extname(new URL(url).pathname).slice(0, 8).replace(/[^a-zA-Z0-9.]/g, '') || '.bin';
  const dest = path.join(TMP_DIR, `${uuidv4()}${ext}`);
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) throw new Error('Tệp vượt quá giới hạn kích thước');
    chunks.push(value);
  }
  await fs.writeFile(dest, Buffer.concat(chunks));
  return dest;
}

// Re-encode anh bang sharp -> vo hieu payload nhung trong anh, tra metadata.
export async function normalizeImage(inputPath) {
  const out = path.join(TMP_DIR, `${uuidv4()}.jpg`);
  const meta = await sharp(inputPath).jpeg({ quality: 90 }).toFile(out);
  return { path: out, width: meta.width, height: meta.height };
}

export async function cleanupTemp(paths = []) {
  for (const p of paths) {
    if (!p) continue;
    try { await fs.rm(p, { force: true }); } catch { /* ignore */ }
  }
}

// POST webhook (qua urlGuard). Khong throw ra caller — chi log.
export async function postWebhook(rawUrl, payload, { timeoutMs = 8000 } = {}) {
  try {
    const { url } = await assertPublicHttpUrl(rawUrl);
    await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    log('system', `Lỗi gọi webhook: ${err.message}`, 'error');
  }
}
