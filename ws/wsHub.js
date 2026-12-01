// ws/wsHub.js — WebSocket day QR/status/log realtime. Xac thuc bang ticket 1 lan.
import { WebSocketServer } from 'ws';
import { v4 as uuidv4 } from 'uuid';
import { log } from '../lib/logStore.js';

const tickets = new Map();     // ticket -> { userId, role, exp }
const clients = new Set();     // { ws, userId, role }
const TICKET_TTL = 30 * 1000;

// Phat ticket cho session da auth. Client dung ticket de mo WS.
export function issueTicket(user) {
  const ticket = uuidv4();
  tickets.set(ticket, { userId: user.id, role: user.role, exp: Date.now() + TICKET_TTL });
  return ticket;
}

function consumeTicket(ticket) {
  const t = tickets.get(ticket);
  if (!t) return null;
  tickets.delete(ticket);
  if (Date.now() > t.exp) return null;
  return t;
}

export function attach(httpServer) {
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req, socket, head) => {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { socket.destroy(); return; }
    if (url.pathname !== '/ws') { socket.destroy(); return; }
    const auth = consumeTicket(url.searchParams.get('ticket') || '');
    if (!auth) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const client = { ws, userId: auth.userId, role: auth.role };
      clients.add(client);
      ws.on('close', () => clients.delete(client));
      ws.on('error', () => clients.delete(client));
      ws.send(JSON.stringify({ event: 'ready' }));
    });
  });

  // Don ticket het han dinh ky.
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of tickets) if (now > v.exp) tickets.delete(k);
  }, 60 * 1000).unref();
}

// Gui toi dung 1 user (theo ownerUserId). QR = quyen chiem tai khoan -> khong broadcast.
export function sendToUser(userId, event, payload) {
  const msg = JSON.stringify({ event, ...payload });
  for (const c of clients) {
    if (c.userId === userId || c.role === 'admin') {
      try { c.ws.send(msg); } catch { /* ignore */ }
    }
  }
}

export function broadcastAdmins(event, payload) {
  const msg = JSON.stringify({ event, ...payload });
  for (const c of clients) if (c.role === 'admin') { try { c.ws.send(msg); } catch { /* ignore */ } }
}
