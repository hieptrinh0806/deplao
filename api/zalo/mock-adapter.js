// api/zalo/mock-adapter.js — Adapter gia lap de test route/service khong can Zalo that.
// Implement dung interface trong adapter.js. Dung khi ZALO_ADAPTER=mock.
import { AdapterError } from './adapter.js';

const accounts = new Map(); // ownId -> AccountInfo

function requireAccount(ownId) {
  const a = accounts.get(String(ownId));
  if (!a) throw new AdapterError('ACCOUNT_NOT_FOUND', `Khong tim thay account ${ownId}`);
  return a;
}

export function createMockAdapter() {
  return {
    async loginZaloAccount({ proxy = null, credentials, onEvent, ownerUserId }) {
      // Gia lap: neu co credentials -> connected luon; khong thi ban QR gia roi connected.
      const ownId = credentials?.mockOwnId || String(Date.now()).slice(-10);
      const info = { ownId, displayName: `Mock ${ownId}`, phone: '0900000000', ownerUserId, proxy, state: 'connecting' };
      accounts.set(ownId, info);
      if (!credentials) {
        onEvent?.({ type: 'qr_generated', ownId, payload: { qrDataUrl: 'data:image/png;base64,MOCK' } });
      }
      info.state = 'connected';
      onEvent?.({ type: 'connected', ownId, payload: { ownId } });
      return { ...info };
    },
    async logoutZaloAccount(ownId) { const a = requireAccount(ownId); a.state = 'disconnected'; },
    async deleteCredentials(ownId) { accounts.delete(String(ownId)); },
    listAccounts() { return [...accounts.values()].map((a) => ({ ...a })); },
    getAccount(ownId) { const a = accounts.get(String(ownId)); return a ? { ...a } : null; },
    async reconnect(ownId) { const a = requireAccount(ownId); a.state = 'connected'; },

    async sendText(ownId, thread, message) { requireAccount(ownId); return { msgId: `m_${Date.now()}`, timestamp: Date.now(), echo: message.text }; },
    async sendImages(ownId, thread, images) { requireAccount(ownId); return { msgId: `m_${Date.now()}`, timestamp: Date.now(), count: images.length }; },
    async sendFile(ownId, thread, file) { requireAccount(ownId); return { msgId: `m_${Date.now()}`, timestamp: Date.now(), name: file.name }; },
    async sendVideo(ownId, thread, video) { requireAccount(ownId); return { msgId: `m_${Date.now()}`, timestamp: Date.now(), url: video.url }; },

    // userId/groupId that cua Zalo la chuoi chu so -> mock cung tra chu so de qua validate.
    async findUserByPhone(ownId, phone) { requireAccount(ownId); return { userId: `9${String(phone).replace(/\D/g, '')}`, displayName: `User ${phone}`, avatar: '', phone, isFriend: false }; },
    async getUserInfo(ownId, userId) { requireAccount(ownId); return { userId, displayName: `User ${userId}`, avatar: '', isFriend: true }; },
    async sendFriendRequest(ownId) { requireAccount(ownId); },
    async getAllFriends(ownId) { requireAccount(ownId); return []; },
    async getAllGroups(ownId) { requireAccount(ownId); return []; },
    async createGroup(ownId, { name, memberIds = [] }) { requireAccount(ownId); return { groupId: String(Date.now()), name, avatar: '', memberCount: memberIds.length + 1, adminIds: [] }; },
    async getGroupInfo(ownId, groupId) { requireAccount(ownId); return { groupId, name: 'Mock Group', avatar: '', memberCount: 1, adminIds: [] }; },
    async addUsersToGroup(ownId) { requireAccount(ownId); },
    async getGroupMembers(ownId) { requireAccount(ownId); return []; },
  };
}
