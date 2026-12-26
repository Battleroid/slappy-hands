// The one place that talks to the WebAssembly module. Used by the page's worker and the scripts in tools/.
import { ABI, BILL, EVENT, IN, SEAT, SIZE, STATE } from './gen/ids.js';

export const STATE_WORDS = STATE.SEATS + SIZE.SEATS * SEAT.WORDS + SIZE.BILLS * BILL.WORDS;
export const INPUT_WORDS = IN.WORDS * SIZE.SEATS;

export class Module {
  /** @param {WebAssembly.Module} compiled @param {number} points how many points there are in all */
  constructor(compiled, points) {
    this.exports = new WebAssembly.Instance(compiled, {}).exports;
    const version = this.exports.sl_version();
    if (version !== ABI.VERSION) throw new Error(`The game module has version ${version}, but the page needs ${ABI.VERSION}. Build again.`);
    this.exports.__wasm_call_ctors?.();
    this.points = points;
    this.run = 0n;
  }

  /** Runs `call`. A trap in Blood comes out as an error that names what went wrong and where. */
  guard(call) {
    try {
      return call(this.exports);
    } catch (error) {
      if (!(error instanceof WebAssembly.RuntimeError)) throw error;
      const [, kind] = /__blood_trap_([a-z_0-9]+?)(?:_id)?[ $(]/.exec(error.stack) ?? [];
      const where = [...error.stack.matchAll(/blood\$([\w.]+)_[0-9a-f]{40}/g)].map(([, name]) => name).filter((name) => !name.startsWith('std.'));
      throw new Error(`The game stopped: ${kind ?? error.message}${where.length ? ` in ${where.slice(0, 3).join(', from ')}` : ''}`, { cause: error });
    }
  }

  begin(seed, seats, level, seconds = 0) {
    if (this.run) this.guard((e) => e.sl_drop(this.run));
    this.run = this.guard((e) => e.sl_new(seed >>> 0, seats, level, seconds));
    this.reserve();
  }

  reserve() {
    this.at ??= {
      input: this.alloc(INPUT_WORDS * 4), points: this.alloc(this.points * 16),
      state: this.alloc(STATE_WORDS * 4), events: this.alloc(EVENT.WORDS * EVENT.CAP * 4),
    };
  }

  alloc(bytes) {
    const at = this.exports.blood_alloc(bytes, 16) >>> 0;
    if (at === 0) throw new Error('Out of memory.');
    return at;
  }

  /** @param {Uint32Array} words INPUT_WORDS of them */
  step(words) {
    new Uint32Array(this.exports.memory.buffer, this.at.input, INPUT_WORDS).set(words);
    if (this.guard((e) => e.sl_step(this.run, this.at.input, INPUT_WORDS)) === 0) throw new Error('The game refused its input.');
  }

  /** Copies the points out: x, y, z and stickiness of each. */
  readPoints(to = new Float32Array(this.points * 4)) {
    this.guard((e) => e.sl_points(this.run, this.at.points, this.points * 4));
    to.set(new Float32Array(this.exports.memory.buffer, this.at.points, this.points * 4));
    return to;
  }

  /** The match as words; read floats through a Float32Array on the same buffer. */
  readState() {
    if (this.guard((e) => e.sl_state(this.run, this.at.state, STATE_WORDS)) !== STATE_WORDS) throw new Error('The state is not what the page expects.');
    return new Uint32Array(this.exports.memory.buffer, this.at.state, STATE_WORDS).slice();
  }

  readEvents() {
    const count = this.guard((e) => e.sl_events(this.run, this.at.events, EVENT.WORDS * EVENT.CAP));
    const u32 = new Uint32Array(this.exports.memory.buffer, this.at.events, count * EVENT.WORDS).slice(), f32 = new Float32Array(u32.buffer);
    return Array.from({ length: count }, (_, i) => {
      const o = i * EVENT.WORDS;
      return { kind: u32[o], seat: u32[o + 1], strength: f32[o + 2], at: [f32[o + 3], f32[o + 4], f32[o + 5]], number: u32[o + 6] };
    });
  }

  hash() { return this.guard((e) => e.sl_hash(this.run)) >>> 0; }
  tune(which, to) { this.guard((e) => e.sl_tune(this.run, which, to)); }

  /** Everything the module knows, to go on with in another instance: all of its state is in its memory. */
  save() { return { run: this.run, at: this.at, memory: this.exports.memory.buffer.slice(0) }; }
  load({ run, at, memory }) {
    const missing = memory.byteLength - this.exports.memory.buffer.byteLength;
    if (missing > 0) this.exports.memory.grow(missing / 65536);
    new Uint8Array(this.exports.memory.buffer).set(new Uint8Array(memory));
    this.run = run;
    this.at = at;
  }
}
