// lib/logStore.js — Ring buffer log in-memory cho UI. Redact secret truoc khi luu.
const MAX = 1000;
const buffer = [];

// Cac pattern giong secret -> thay bang [redacted]. Chan ro ri cookie/key ra UI/log.
const REDACT_PATTERNS = [
  /(cookie["'=:\s]+)[^\s"',}]+/gi,
  /(x-api-key["'=:\s]+)[^\s"',}]+/gi,
  /(authorization["'=:\s]+)[^\s"',}]+/gi,
  /(imei["'=:\s]+)[^\s"',}]+/gi,
  /(password["'=:\s]+)[^\s"',}]+/gi,
];

function redact(msg) {
  let s = String(msg);
  for (const re of REDACT_PATTERNS) s = s.replace(re, '$1[redacted]');
  return s;
}

// log(scope, message, level) — scope co the la ownId de loc theo account.
export function log(scope, message, level = 'info') {
  const entry = { ts: Date.now(), level, scope: String(scope || 'system'), message: redact(message) };
  buffer.push(entry);
  if (buffer.length > MAX) buffer.shift();
  // Van in ra stdout (da redact) de docker logs bat duoc.
  const line = `[${new Date(entry.ts).toISOString()}] ${level.toUpperCase()} (${entry.scope}) ${entry.message}`;
  if (level === 'error') console.error(line);
  else console.log(line);
  return entry;
}

// getRecent(n, filterScopes?) — filterScopes = null nghia la lay het (admin).
export function getRecent(n = 200, filterScopes = null) {
  let items = buffer;
  if (filterScopes) {
    const allow = new Set(filterScopes.map(String));
    allow.add('system');
    items = items.filter((e) => allow.has(e.scope));
  }
  return items.slice(-n);
}
