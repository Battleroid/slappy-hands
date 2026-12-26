// Plays what the module has made. Every sound comes from where it happens on the table.
import { EVENT, SEAT, SIZE, SOUND, STATE } from './gen/ids.js';

export function createSound(allowed) {
  let context, out, buffers = [], whirls = [], exports_, wanted = false, viewer = 0;

  function make() {
    const { memory } = exports_;
    for (let id = 0; id < SOUND.KINDS; id++) {
      const length = exports_.sl_sound_length(id), at = exports_.blood_alloc(length * 4, 16) >>> 0;
      exports_.sl_sound(id, at, length);
      const buffer = context.createBuffer(1, length, 48000);
      buffer.copyToChannel(new Float32Array(memory.buffer, at, length), 0);
      exports_.blood_free(at, length * 4);
      buffers[id] = buffer;
    }
    out = context.createDynamicsCompressor();
    out.threshold.value = -14; out.ratio.value = 5; out.release.value = 0.12;
    const all = context.createGain(); all.gain.value = 0.8; out.connect(all).connect(context.destination);
    for (let s = 0; s < SIZE.SEATS; s++) {
      const source = context.createBufferSource(), gain = context.createGain(), pan = context.createStereoPanner();
      source.buffer = buffers[SOUND.WHIRL]; source.loop = true; gain.gain.value = 0;
      source.connect(gain).connect(pan).connect(out); source.start(0, s * 0.4);
      whirls.push({ source, gain, pan });
    }
  }
  /** Left or right of the viewer, for a place on the table. */
  const side = ([x, , z]) => Math.max(-0.8, Math.min(0.8, [x, -z, -x, z][viewer] * 1.4));
  function play(id, at, volume, rate = 1) {
    if (!context || !allowed() || volume < 0.01) return;
    const source = context.createBufferSource(), gain = context.createGain(), pan = context.createStereoPanner();
    source.buffer = buffers[id]; source.playbackRate.value = rate * (0.94 + Math.random() * 0.12);
    gain.gain.value = volume; pan.pan.value = at ? side(at) : 0;
    source.connect(gain).connect(pan).connect(out); source.start();
  }

  return {
    set compiled(module) { exports_ = new WebAssembly.Instance(module, {}).exports; exports_.__wasm_call_ctors?.(); if (wanted) this.wake(); },
    /** Browsers only allow sound after a click. */
    wake() {
      wanted = true;
      if (!exports_) return;
      if (!context) { context = new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 }); make(); }
      context.resume();
    },
    happen({ kind, seat, strength, at, number }, own) {
      viewer = Math.max(0, own);
      const mine = seat === own ? 1 : 0.5;
      if (kind === EVENT.SLAP) play(SOUND.SLAP, at, Math.min(1, 0.25 + strength * 0.22) * mine, 1.12 - Math.min(0.25, strength * 0.05));
      if (kind === EVENT.PEEL) play(SOUND.PEEL, at, Math.min(0.6, 0.15 + number * 0.007) * mine);
      if (kind === EVENT.THROW) play(SOUND.THROW, at, Math.min(0.5, strength * 0.12) * mine, 0.8 + strength * 0.08);
      if (kind === EVENT.GRAB) play(SOUND.PAPER, at, 0.45 * mine);
      if (kind === EVENT.DEAL) play(SOUND.DEAL, at, 0.40);
      if (kind === EVENT.BANK) play(SOUND.BANK, at, seat === own ? 0.55 : 0.16);
      if (kind === EVENT.STEAL) play(SOUND.STEAL, at, seat === own ? 0.6 : 0.2, seat === own ? 1 : 0.8);
      if (kind === EVENT.COUNT) play(number ? SOUND.COUNT : SOUND.GO, null, 0.45);
      if (kind === EVENT.WIN) play(SOUND.WIN, null, seat === own ? 0.7 : 0.3, seat === own ? 1 : 0.75);
    },
    /** The swish of every hand that is whirled around. */
    follow(state, own, on) {
      if (!context) return;
      const f32 = new Float32Array(state.buffer, state.byteOffset, state.length), now = context.currentTime;
      whirls.forEach(({ source, gain, pan }, s) => {
        const o = STATE.SEATS + s * SEAT.WORDS, speed = f32[o + SEAT.SPEED], air = state[o + SEAT.STUCK] + state[o + SEAT.HOLDS] < 4;
        const loud = on && allowed() && air && state[o + SEAT.PAY] & 1 ? Math.min(0.5, Math.max(0, speed - 0.8) ** 2 * 0.035) * (s === own ? 1 : 0.3) : 0;
        gain.gain.setTargetAtTime(loud, now, 0.03);
        source.playbackRate.setTargetAtTime(0.6 + speed * 0.22, now, 0.03);
        pan.pan.setTargetAtTime(side([f32[o], 0, f32[o + 2]]), now, 0.05);
      });
    },
  };
}
