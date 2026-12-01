// lib/urlGuard.js — Chong SSRF cho URL do user nhap (webhook, proxy, media).
// Server tu POST/tai ve URL user cung cap -> phai chan IP noi bo & cloud metadata.
import dns from 'node:dns/promises';
import net from 'node:net';
import { config } from './config.js';

// Kiem tra 1 IP co thuoc dai private/loopback/link-local/metadata khong.
export function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) {
    const p = ip.split('.').map(Number);
    if (p[0] === 10) return true;                          // 10.0.0.0/8
    if (p[0] === 127) return true;                         // loopback
    if (p[0] === 0) return true;                           // 0.0.0.0/8
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true; // 172.16/12
    if (p[0] === 192 && p[1] === 168) return true;         // 192.168/16
    if (p[0] === 169 && p[1] === 254) return true;         // link-local + cloud metadata 169.254.169.254
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true; // CGNAT 100.64/10
    return false;
  }
  if (net.isIPv6(ip)) {
    const s = ip.toLowerCase();
    if (s === '::1' || s === '::') return true;            // loopback / unspecified
    if (s.startsWith('fc') || s.startsWith('fd')) return true; // unique local fc00::/7
    if (s.startsWith('fe80')) return true;                 // link-local
    // IPv4-mapped ::ffff:a.b.c.d -> kiem tra phan IPv4
    const m = s.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (m) return isPrivateAddress(m[1]);
    return false;
  }
  return true; // khong parse duoc -> coi nhu khong an toan
}

// Xac thuc URL public HTTP(S). Tra ve { url: URL, addresses: string[] } de caller pin IP neu muon.
// Nem loi neu: scheme sai, co userinfo, port la, host resolve ra IP private.
export async function assertPublicHttpUrl(raw, { allowHttp = config.allowHttpWebhook } = {}) {
  let url;
  try {
    url = new URL(String(raw));
  } catch {
    throw new Error('URL không hợp lệ');
  }

  const scheme = url.protocol.replace(':', '');
  if (scheme !== 'https' && !(scheme === 'http' && allowHttp)) {
    throw new Error(`Giao thức không được phép: ${scheme} (chỉ chấp nhận https${allowHttp ? '/http' : ''})`);
  }
  if (url.username || url.password) throw new Error('URL không được chứa thông tin đăng nhập');

  const port = url.port ? Number(url.port) : (scheme === 'https' ? 443 : 80);
  if (![80, 443].includes(port)) throw new Error(`Cổng không được phép: ${port}`);

  // Neu host la IP literal -> kiem tra truc tiep.
  const host = url.hostname;
  if (net.isIP(host)) {
    if (isPrivateAddress(host)) throw new Error('Địa chỉ IP nội bộ bị chặn');
    return { url, addresses: [host] };
  }

  // Resolve DNS -> moi IP phai public (chong tro domain ve IP noi bo).
  let records;
  try {
    records = await dns.lookup(host, { all: true });
  } catch {
    throw new Error(`Không phân giải được tên miền: ${host}`);
  }
  if (!records.length) throw new Error('Tên miền không có bản ghi DNS');
  for (const r of records) {
    if (isPrivateAddress(r.address)) throw new Error('Tên miền trỏ về IP nội bộ (SSRF) - bị chặn');
  }
  return { url, addresses: records.map((r) => r.address) };
}

// fetch toi URL public, tu theo redirect toi da maxHops lan; MOI buoc deu qua assertPublicHttpUrl
// (chong redirect ve IP noi bo). 301/302/303 -> doi sang GET bo body (giong trinh duyet) — can cho
// Google Apps Script: POST /exec chay doPost roi 302 sang script.googleusercontent.com de lay ket qua.
export async function fetchPublic(raw, options = {}, { maxHops = 3 } = {}) {
  let { url } = await assertPublicHttpUrl(raw);
  let opts = { ...options, redirect: 'manual' };
  for (let hop = 0; ; hop++) {
    const res = await fetch(url, opts);
    if (res.status < 300 || res.status >= 400 || !res.headers.get('location')) return res;
    await res.body?.cancel();
    if (hop >= maxHops) throw new Error(`Quá nhiều lần chuyển hướng (>${maxHops})`);
    ({ url } = await assertPublicHttpUrl(new URL(res.headers.get('location'), url).href));
    if ([301, 302, 303].includes(res.status)) {
      const { body, ...rest } = opts;
      const headers = { ...(rest.headers || {}) };
      for (const k of Object.keys(headers)) if (/^content-type$/i.test(k)) delete headers[k];
      opts = { ...rest, method: 'GET', headers };
    }
  }
}
