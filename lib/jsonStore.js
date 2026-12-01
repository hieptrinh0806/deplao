// lib/jsonStore.js — Doc/ghi file JSON an toan: atomic write, chong path traversal.
import fs from 'node:fs/promises';
import path from 'node:path';

// Ghi atomic: ghi ra file tmp cung thu muc roi rename (rename la atomic tren cung filesystem).
// Tranh file hong nua chung khi crash giua chung.
export async function writeJsonAtomic(filePath, data, { mode = 0o600 } = {}) {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.tmp`);
  const json = JSON.stringify(data, null, 2);
  await fs.writeFile(tmp, json, { mode });
  await fs.rename(tmp, filePath);
}

export async function readJson(filePath, fallback) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    // File hong -> nem loi de tang tren xu ly, khong nuot am tham.
    throw err;
  }
}

// Giai quyet duong dan an toan trong 1 thu muc goc: chong ../ va absolute escape.
// Tra ve duong dan tuyet doi da xac thuc, hoac nem loi neu thoat ra ngoai baseDir.
export function safeJoin(baseDir, ...segments) {
  const base = path.resolve(baseDir);
  const target = path.resolve(base, ...segments);
  const rel = path.relative(base, target);
  if (rel === '' || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
    throw new Error('path escape detected');
  }
  return target;
}
