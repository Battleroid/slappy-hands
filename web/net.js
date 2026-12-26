// Rooms. The host's browser runs the match and sends everybody's input of every step; guests send theirs to the host.
// All of it goes through the server at first, and directly between the browsers once they have found each other.
import { SIZE } from './gen/ids.js';

const FRAME = 1, INPUT = 2, PIECE = 3, WORDS = 16, PART = 48 * 1024;
const NAMES = ['Blue', 'Yellow', 'Red', 'Green'];
/** The seat across the table first, then the sides. */
const ORDER = [2, 1, 3];

function connect(first) {
  const socket = new WebSocket(new URL('.', location.href).href.replace(/^http/, 'ws'));
  socket.binaryType = 'arraybuffer';
  return new Promise((resolve, reject) => {
    const slow = setTimeout(() => { reject(new Error('The room server doesn’t answer.')); socket.close(); }, 8000);
    socket.onopen = () => socket.send(JSON.stringify(first));
    socket.onerror = () => { clearTimeout(slow); reject(new Error('Rooms need the game’s own server, and it can’t be reached.')); };
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      clearTimeout(slow);
      if (message.t === 'room') resolve({ socket, code: message.code, ice: message.ice ?? [] });
      else { reject(new Error(message.why ?? 'The room did not open.')); socket.close(); }
    };
  });
}

/** A direct line between host and guest. Until it is open, and if it never is, `send` answers false. */
function line(ice, calls, tell, hear) {
  let peer, channel, waiting = [];
  try { peer = new RTCPeerConnection({ iceServers: ice }); } catch { return { hear() {}, send: () => false, close() {} }; }
  const use = (c) => { channel = c; c.binaryType = 'arraybuffer'; c.onmessage = ({ data }) => hear(data); };
  peer.onicecandidate = ({ candidate }) => { if (candidate) tell({ k: 'rtc', candidate }); };
  peer.ondatachannel = ({ channel: c }) => use(c);
  if (calls) {
    use(peer.createDataChannel('match'));
    peer.createOffer().then((offer) => peer.setLocalDescription(offer)).then(() => tell({ k: 'rtc', description: peer.localDescription })).catch(() => {});
  }
  return {
    async hear({ description, candidate }) {
      try {
        if (description) {
          await peer.setRemoteDescription(description);
          if (description.type === 'offer') { await peer.setLocalDescription(await peer.createAnswer()); tell({ k: 'rtc', description: peer.localDescription }); }
          for (const c of waiting.splice(0)) await peer.addIceCandidate(c);
        } else if (candidate) { if (peer.remoteDescription) await peer.addIceCandidate(candidate); else waiting.push(candidate); }
      } catch (error) { console.info('No direct line:', error.message); }
    },
    send(bytes) { if (channel?.readyState !== 'open') return false; try { channel.send(bytes); return true; } catch { return false; } },
    get open() { return channel?.readyState === 'open'; },
    close() { peer.close(); },
  };
}

const squeeze = async (bytes, way) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(way)).arrayBuffer());

/** `round` tells matches apart: what is left of the last one may still be on its way when the next begins. */
function packFrame({ tick, words, hash }, round) {
  const bytes = new Uint8Array(11 + WORDS * 4), view = new DataView(bytes.buffer);
  bytes[0] = FRAME; view.setUint32(1, tick, true); bytes[5] = hash === undefined ? 0 : 1; view.setUint32(6, hash ?? 0, true); bytes[10] = round;
  bytes.set(new Uint8Array(words.buffer, words.byteOffset, WORDS * 4), 11);
  return bytes;
}

export async function hostRoom(talk) {
  const { socket, code, ice } = await connect({ t: 'host' });
  const guests = new Map();       // number -> { seat, line, plays }
  let options = null, round = 0;
  const tell = (id, data) => { if (socket.readyState === 1) socket.send(JSON.stringify({ t: 'to', id, data })); };
  const people = () => { const list = Array(SIZE.SEATS).fill(null); list[0] = { name: NAMES[0] }; for (const g of guests.values()) list[g.seat] = { name: NAMES[g.seat] }; return list; };
  const announce = () => { for (const [id, g] of guests) tell(id, { k: 'people', people: people(), seat: g.seat }); talk.people(people(), 0); };
  function send(id, guest, bytes) {
    if (guest.line.send(bytes) || socket.readyState !== 1) return;
    const whole = new Uint8Array(bytes.length + 1); whole[0] = id; whole.set(bytes, 1); socket.send(whole);
  }
  function hear(id, data) {
    const guest = guests.get(id), view = new DataView(data);
    if (!guest?.plays || view.byteLength !== 15 || view.getUint8(0) !== INPUT || view.getUint8(14) !== round) return;
    const number = view.getUint32(1, true), x = view.getFloat32(5, true), z = view.getFloat32(9, true);
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    // Two ways lead here, so one may overtake the other.
    if (number <= guest.number) return;
    guest.number = number;
    talk.worker({ type: 'input', seat: guest.seat, number, x, z, hold: view.getUint8(13) === 1 });
  }
  /** Brings a guest into the match that is on: first the rules, then everything the module knows. */
  function letIn(id) {
    const guest = guests.get(id);
    guest.plays = true; guest.number = 0;
    tell(id, { k: 'begin', options: { ...options, seat: guest.seat }, round, midway: true });
    talk.worker({ type: 'save', to: id });
  }
  socket.onmessage = ({ data }) => {
    if (typeof data !== 'string') { hear(new Uint8Array(data)[0], data.slice(1)); return; }
    const message = JSON.parse(data);
    if (message.t === 'joined') {
      const taken = [...guests.values()].map((g) => g.seat), seat = ORDER.find((s) => !taken.includes(s));
      guests.set(message.id, { seat, plays: false, number: 0, line: line(ice, true, (d) => tell(message.id, d), (bytes) => hear(message.id, bytes)) });
      announce();
      if (options && !room.over) letIn(message.id);
    } else if (message.t === 'left') {
      const guest = guests.get(message.id);
      if (!guest) return;
      guest.line.close(); guests.delete(message.id);
      talk.worker({ type: 'leave', seat: guest.seat });
      announce();
    } else if (message.t === 'to' && guests.has(message.id)) {
      if (message.data?.k === 'rtc') guests.get(message.id).line.hear(message.data);
      if (message.data?.k === 'lost' && options) talk.worker({ type: 'save', to: message.id });
    }
  };
  socket.onclose = () => { if (!room.closed) { room.closed = true; talk.ended('The connection to the room was lost.'); } };
  const room = {
    code, seat: 0, get people() { return people(); }, closed: false, over: false,
    get direct() { return [...guests.values()].filter((g) => g.line.open).length; },
    start() {
      options = { seed: crypto.getRandomValues(new Uint32Array(1))[0], seats: 15, level: talk.level(), seconds: 0 };
      room.over = false; round = round % 255 + 1;
      for (const [id, g] of guests) { g.plays = true; g.number = 0; tell(id, { k: 'begin', options: { ...options, seat: g.seat }, round }); }
      talk.begin({ ...options, seat: 0, names: people().map((p) => p?.name) });
      talk.people(people(), 0);
    },
    frame(frame) { if (!guests.size) return; const bytes = packFrame(frame, round); for (const [id, g] of guests) if (g.plays) send(id, g, bytes); },
    async saved({ to, tick, run, at, memory }) {
      const guest = guests.get(to);
      if (!guest) return;
      const small = await squeeze(memory, new CompressionStream('gzip'));
      // The pieces and this note go the same way, so that they arrive in this order.
      tell(to, { k: 'saved', tick, run: String(run), at, size: small.length });
      for (let i = 0; i < small.length; i += PART) {
        const part = small.subarray(i, i + PART), whole = new Uint8Array(part.length + 6);
        whole[0] = to; whole[1] = PIECE; new DataView(whole.buffer).setUint32(2, i, true); whole.set(part, 6);
        if (socket.readyState === 1) socket.send(whole);
      }
    },
    mine() {}, astray() {},
    close() { room.closed = true; for (const g of guests.values()) g.line.close(); socket.close(); },
  };
  return room;
}

export async function joinRoom(wanted, talk) {
  const { socket, code, ice } = await connect({ t: 'join', code: wanted });
  let people = [], seat = 2, options = null, coming = null, next = 1, early = new Map(), asked = 0, round = 0, others = [];
  const tell = (data) => { if (socket.readyState === 1) socket.send(JSON.stringify({ t: 'to', data })); };

  function hear(data) {
    const view = new DataView(data), kind = view.getUint8(0);
    if (kind === FRAME) {
      const tick = view.getUint32(1, true);
      if (view.getUint8(10) !== round) { others.push(data); if (others.length > 600) others.shift(); return; }
      early.set(tick, { tick, words: new Uint32Array(data.slice(11)), hash: view.getUint8(5) ? view.getUint32(6, true) : undefined });
      if (!coming) flush();
    } else if (kind === PIECE && coming) {
      const part = new Uint8Array(data, 5);
      coming.bytes.set(part, view.getUint32(1, true)); coming.got += part.length;
      if (coming.got >= coming.size) unpack(coming);
    }
  }
  /** Hands on the steps that follow each other; one that came too early waits for those before it. */
  function flush() {
    const frames = [];
    while (early.has(next)) { frames.push(early.get(next)); early.delete(next); next++; }
    if (frames.length) talk.worker({ type: 'frames', frames });
  }
  async function unpack({ tick, run, at, bytes }) {
    const memory = (await squeeze(bytes, new DecompressionStream('gzip'))).buffer, saved = { tick, run: BigInt(run), at, memory };
    if (options) { talk.begin({ ...options, from: saved }); options = null; } else talk.worker({ type: 'load', saved });
    coming = null; next = tick + 1;
    for (const t of early.keys()) if (t <= tick) early.delete(t);
    flush();
  }
  const direct = line(ice, false, tell, hear);
  let ready; const first = new Promise((resolve) => { ready = resolve; });
  socket.onmessage = ({ data }) => {
    if (typeof data !== 'string') { hear(data); return; }
    const message = JSON.parse(data);
    if (message.t === 'closed') { room.closed = true; direct.close(); talk.ended('The host has left, so the match is over.'); return; }
    const said = message.data;
    if (message.t !== 'to' || !said) return;
    if (said.k === 'rtc') direct.hear(said);
    if (said.k === 'people') { people = said.people; seat = said.seat; ready(); if (room.told) talk.people(people, seat); }
    if (said.k === 'begin') {
      const all = { ...said.options, names: people.map((p) => p?.name) };
      early = new Map(); next = 1; coming = null; round = said.round;
      if (said.midway) { options = all; coming = { size: Infinity, got: 0, bytes: new Uint8Array(0) }; } else talk.begin(all);
      for (const data of others.splice(0)) hear(data);
    }
    if (said.k === 'saved') coming = { ...said, got: 0, bytes: new Uint8Array(said.size) };
  };
  socket.onclose = () => { if (!room.closed) { room.closed = true; direct.close(); talk.ended('The connection to the room was lost.'); } };
  const room = {
    code, told: false, get seat() { return seat; }, get people() { return people; }, closed: false,
    get direct() { return direct.open ? 1 : 0; },
    start() {}, frame() {}, saved() {},
    mine({ x, z, hold, number }) {
      const bytes = new Uint8Array(15), view = new DataView(bytes.buffer);
      bytes[0] = INPUT; view.setUint32(1, number, true); view.setFloat32(5, x, true); view.setFloat32(9, z, true); bytes[13] = hold ? 1 : 0; bytes[14] = round;
      if (!direct.send(bytes) && socket.readyState === 1) socket.send(bytes);
    },
    /** This page's match has come apart from the host's: ask for all of it again, and keep the steps that come until it is here. */
    astray() {
      if (coming || performance.now() - asked < 3000) return;
      coming = { size: Infinity, got: 0, bytes: new Uint8Array(0) };
      asked = performance.now(); room.repairs++; tell({ k: 'lost' });
    },
    repairs: 0,
    close() { room.closed = true; direct.close(); socket.close(); },
  };
  await Promise.race([first, new Promise((_, no) => setTimeout(() => no(new Error('The host doesn’t answer.')), 8000))]);
  room.told = true;
  return room;
}
