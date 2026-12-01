// api/zalo/adapter.js — INTERFACE adapter + registry + loi chuan hoa.
// Core (zaloService, routes, taskPuller) CHI goi qua day. Khong file nao ngoai
// zca-adapter.js duoc import 'zca-js'. Muon thay bang Zalo OA API -> viet oa-adapter.js
// implement dung typedef ben duoi va doi 1 dong setAdapter() trong server.js.

/**
 * ===== Kieu du lieu trung lap (adapter PHAI map ve dung shape nay) =====
 * @typedef {Object} ZaloCredentials
 * @property {string} imei
 * @property {object|string} cookie      // opaque voi core
 * @property {string} userAgent
 * @property {string} ownerUserId
 *
 * @typedef {Object} AccountInfo
 * @property {string} ownId              // CHI chu so
 * @property {string} displayName
 * @property {string} phone
 * @property {string} ownerUserId
 * @property {string|null} proxy
 * @property {'connecting'|'qr_pending'|'qr_scanned'|'connected'|'disconnected'|'suspended'} state
 *
 * @typedef {Object} AdapterEvent
 * @property {'qr_generated'|'qr_scanned'|'qr_expired'|'connected'|'disconnected'|'suspended'|'message_received'|'error'} type
 * @property {string=} ownId
 * @property {object} payload
 */

// ===== Loi chuan hoa =====
export class AdapterError extends Error {
  /** @param {string} code @param {string} message @param {boolean} retryable */
  constructor(code, message, retryable = false) {
    super(message);
    this.name = 'AdapterError';
    this.code = code; // NOT_LOGGED_IN | ACCOUNT_NOT_FOUND | RATE_LIMITED | TARGET_NOT_FOUND | PERMISSION_DENIED | NETWORK | QR_EXPIRED | SUSPENDED | UNKNOWN
    this.retryable = retryable;
  }
}

// Danh sach method BAT BUOC cua moi adapter — dung de validate luc setAdapter.
const REQUIRED_METHODS = [
  'loginZaloAccount', 'logoutZaloAccount', 'deleteCredentials', 'listAccounts', 'getAccount', 'reconnect',
  'sendText', 'sendImages', 'sendFile', 'sendVideo',
  'findUserByPhone', 'getUserInfo', 'sendFriendRequest', 'getAllFriends', 'getAllGroups',
  'createGroup', 'getGroupInfo', 'addUsersToGroup', 'getGroupMembers',
];

// ===== Registry =====
let current = null;

export function setAdapter(adapter) {
  const missing = REQUIRED_METHODS.filter((m) => typeof adapter[m] !== 'function');
  if (missing.length) throw new Error(`Adapter thieu method: ${missing.join(', ')}`);
  current = adapter;
}

export function getAdapter() {
  if (!current) throw new AdapterError('UNKNOWN', 'Adapter chưa được khởi tạo');
  return current;
}

// Bao moi call adapter bang timeout — zca-js unofficial co the treo, khong duoc giu request.
export function withTimeout(promise, ms = 30000, label = 'adapter call') {
  let t;
  const timeout = new Promise((_, reject) => {
    t = setTimeout(() => reject(new AdapterError('NETWORK', `${label} quá thời gian chờ (${ms}ms)`, true)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(t));
}
