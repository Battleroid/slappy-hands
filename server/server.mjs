// node server/server.mjs
// Serves the game and brings players together. A room is one host and up to three guests, found by four letters.
// Everything a match needs can go through here; when two browsers manage to reach each other directly (WebRTC), only
// their greetings do. PORT is 8080 and HOST every address unless set; ICE_SERVERS is a JSON list for WebRTC; BASE_PATH is
// where the game lies on its site, such as /slappy-hands, for a proxy that passes the path on as it is.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomInt } from 'node:crypto';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { WebSocketServer } from 'ws';

const WEB = resolve(import.meta.dirname, '../web');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.wasm': 'application/wasm', '.wgsl': 'text/plain; charset=utf-8', '.bin': 'application/octet-stream',
};
const GUESTS = 3, ROOMS = 500, IDLE = 30_000, LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
/** Bytes that may wait for a slow connection before it is dropped. */
const BACKLOG = 16 * 1024 * 1024;

export function start({ port = 8080, host = '0.0.0.0', ice = [], base = '' } = {}) {
  if (base && !/^(\/[\w.-]+)+$/.test(base)) throw new Error(`BASE_PATH must look like /slappy-hands, not ${base}`);
  const rooms = new Map();
  const server = createServer(async (request, response) => {
    try {
      if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405).end(); return; }
      const { pathname: asked, search } = new URL(request.url, 'http://localhost');
      if (asked === '/health') { response.writeHead(200, { 'content-type': 'text/plain' }).end('ok'); return; }
      // Without the slash at its end, the page would look for its files one level too high.
      if (base && asked === base) { response.writeHead(308, { location: `${base}/${search}` }).end(); return; }
      if (!asked.startsWith(`${base}/`)) throw new Error('outside');
      const pathname = asked.slice(base.length);
      const path = normalize(join(WEB, decodeURIComponent(pathname.endsWith('/') ? `${pathname}index.html` : pathname)));
      if (!path.startsWith(WEB + sep) || !TYPES[extname(path)]) throw new Error('outside');
      const body = await readFile(path);
      response.writeHead(200, { 'content-type': TYPES[extname(path)], 'content-length': body.length, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
      response.end(request.method === 'HEAD' ? undefined : body);
    } catch {
      response.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
    }
  });

  const sockets = new WebSocketServer({ server, maxPayload: 1024 * 1024 });
  const say = (socket, message) => { if (socket?.readyState === 1) socket.send(JSON.stringify(message)); };
  const pass = (socket, bytes) => {
    if (socket?.readyState !== 1) return;
    if (socket.bufferedAmount > BACKLOG) socket.terminate(); else socket.send(bytes, { binary: true });
  };

  function leave(socket) {
    const { room, id } = socket;
    if (!room) return;
    socket.room = null;
    if (room.host === socket) {
      rooms.delete(room.code);
      for (const guest of room.guests.values()) { guest.room = null; say(guest, { t: 'closed' }); guest.close(); }
    } else if (room.guests.delete(id)) say(room.host, { t: 'left', id });
  }

  sockets.on('connection', (socket) => {
    socket.alive = true;
    socket.on('pong', () => { socket.alive = true; });
    socket.on('error', () => {});
    socket.on('close', () => leave(socket));
    socket.on('message', (data, binary) => {
      const { room } = socket;
      if (binary) {
        // A host's first byte says whom it is for, 255 for everybody; a guest's bytes reach the host with the guest's number in front.
        if (!room || data.length < 2) return;
        if (room.host !== socket) { pass(room.host, Buffer.concat([Buffer.from([socket.id]), data])); return; }
        const body = data.subarray(1);
        if (data[0] === 255) for (const guest of room.guests.values()) pass(guest, body); else pass(room.guests.get(data[0]), body);
        return;
      }
      let message;
      try { message = JSON.parse(data.toString()); } catch { return; }
      if (message === null || typeof message !== 'object') return;
      if (message.t === 'host' && !room) {
        if (rooms.size >= ROOMS) { say(socket, { t: 'no', why: 'There are too many rooms open. Try again in a while.' }); return; }
        let code;
        do code = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join(''); while (rooms.has(code));
        socket.room = { code, host: socket, guests: new Map(), next: 1 };
        rooms.set(code, socket.room);
        say(socket, { t: 'room', code, ice });
      } else if (message.t === 'join' && !room) {
        const found = rooms.get(String(message.code ?? '').toUpperCase());
        if (!found) say(socket, { t: 'no', why: 'No room has that code.' });
        else if (found.guests.size >= GUESTS) say(socket, { t: 'no', why: 'That room is full.' });
        else {
          socket.room = found; socket.id = found.next; found.next = found.next % 250 + 1;
          while (found.guests.has(found.next)) found.next = found.next % 250 + 1;
          found.guests.set(socket.id, socket);
          say(socket, { t: 'room', code: found.code, ice });
          say(found.host, { t: 'joined', id: socket.id });
        }
      } else if (message.t === 'to' && room) {
        if (room.host === socket) say(room.guests.get(message.id), { t: 'to', data: message.data });
        else say(room.host, { t: 'to', id: socket.id, data: message.data });
      }
    });
  });
  // Connections that are gone without a word.
  const beat = setInterval(() => { for (const s of sockets.clients) { if (!s.alive) { s.terminate(); continue; } s.alive = false; s.ping(); } }, IDLE);
  beat.unref();

  return new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(port, host, () => done({ port: server.address().port, rooms, close: () => { clearInterval(beat); for (const s of sockets.clients) s.terminate(); server.close(); } }));
  });
}

if (process.argv[1] === import.meta.filename) {
  const { port } = await start({ port: Number(process.env.PORT ?? 8080), host: process.env.HOST ?? '0.0.0.0', ice: JSON.parse(process.env.ICE_SERVERS || '[]'), base: process.env.BASE_PATH ?? '' });
  console.log(`Slappy is at http://localhost:${port}${process.env.BASE_PATH ?? ''}/`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));
}
