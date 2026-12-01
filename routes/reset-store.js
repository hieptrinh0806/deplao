// routes/reset-store.js — Token dat lai mat khau (quen mat khau).
// NGUYEN TAC BAO MAT:
//  - File chi luu HASH (sha256) cua token, khong luu token goc. Lo file => khong dung lai duoc.
//  - Token dung 1 lan: doi mat khau xong la xoa.
//  - Co han su dung (config.resetTokenTtlMin). Token het han bi don dinh ky.
//  - Moi user chi giu 1 token song: xin token moi -> huy token cu.
import crypto from 'node:crypto';
import path from 'node:path';
import { DATA_DIR, config } from '../lib/config.js';
import { readJson, writeJsonAtomic } from '../lib/jsonStore.js';

const FILE = path.join(DATA_DIR, 'password_resets.json');

function hash(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

async function load() {
  const list = await readJson(FILE, []);
  return Array.isArray(list) ? list : [];
}

async function save(list) {
  await writeJsonAtomic(FILE, list);
}

// Bo cac ban ghi da het han (don rac moi lan doc/ghi).
function prune(list) {
  const now = Date.now();
  return list.filter((r) => new Date(r.expiresAt).getTime() > now);
}

// Tao token moi cho user. Tra ve token GOC (chi lan nay) de nhet vao link email.
export async function issueResetToken(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const list = prune(await load()).filter((r) => r.userId !== userId); // huy token cu cua user
  list.push({
    userId,
    tokenHash: hash(token),
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + config.resetTokenTtlMin * 60 * 1000).toISOString(),
  });
  await save(list);
  return token;
}

// Doi chieu token -> tra ve userId neu hop le, null neu sai/het han.
export async function verifyResetToken(token) {
  if (!token || typeof token !== 'string') return null;
  const list = prune(await load());
  const rec = list.find((r) => r.tokenHash === hash(token));
  return rec ? rec.userId : null;
}

// Xoa token sau khi dung xong (hoac khi user bi xoa).
export async function consumeResetToken(token) {
  const list = prune(await load());
  await save(list.filter((r) => r.tokenHash !== hash(token)));
}

export async function clearTokensForUser(userId) {
  const list = prune(await load());
  await save(list.filter((r) => r.userId !== userId));
}
