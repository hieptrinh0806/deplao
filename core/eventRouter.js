// Dung chung cho khoi phuc phien va dang nhap QR; khong chan adapter.
import { recordIncoming } from './messageStore.js';
import { dispatchEvent } from './webhooksStore.js';
import { sendToUser } from '../ws/wsHub.js';
import { log } from '../lib/logStore.js';

// Chi giu cac truong du lieu tin nhan can cho tich hop.
function cleanRaw(data) {
  const raw = {};
  for (const key of ['msgId', 'cliMsgId', 'uidFrom', 'idTo', 'dName', 'ts', 'msgType']) {
    if (['string', 'number', 'boolean'].includes(typeof data?.[key])) raw[key] = data[key];
  }
  if (typeof data?.content === 'string') raw.content = data.content;
  else if (data?.content && typeof data.content === 'object') {
    raw.content = {};
    for (const key of ['title', 'description', 'href', 'thumb']) if (typeof data.content[key] === 'string') raw.content[key] = data.content[key];
  }
  return raw;
}
export function handleAdapterEvent(ownerUserId, ev) {
  const background = async () => {
    if (ev.type === 'message_received') {
      const raw = ev.payload?.raw;
      const payload = await recordIncoming(ev.ownId, raw);
      if (!payload) return;
      if (ownerUserId) sendToUser(ownerUserId, 'zalo_event', { type: ev.type, ownId: ev.ownId, payload });
      if (!raw?.isHistory && !raw?.history && !ev.payload?.history && !payload.message.history) {
        await dispatchEvent(ev.ownId, 'message.received', { ...payload, raw: cleanRaw(raw?.data) });
      }
      return;
    }
    if (ownerUserId) sendToUser(ownerUserId, 'zalo_event', { type: ev.type, ownId: ev.ownId, payload: ev.payload });
    if (['connected', 'disconnected'].includes(ev.type)) await dispatchEvent(ev.ownId, `zalo.${ev.type}`, ev.payload);
  };
  const result = background().catch((err) => log(ev.ownId || 'system', `Lỗi xử lý sự kiện: ${err.message}`, 'error'));
  return result;
}
