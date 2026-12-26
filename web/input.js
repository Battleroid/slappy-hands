// The mouse (or a finger) as the handle: where it is on the player's side of the table, and the button.
// During play the page keeps the mouse, so that it can't leave the window or click on something else. Where the browser
// doesn't allow that, and for a finger, the handle is simply where the pointer is.
export function watchPointer(element, tell, { lost, held }) {
  const at = { x: 0, z: 0.42, hold: false };
  let on = false, letting = false, asked = false;
  const locked = () => document.pointerLockElement === element;
  const put = (x, z) => { at.x = Math.max(-0.4, Math.min(0.4, x)); at.z = Math.max(0.16, Math.min(0.74, z)); };
  const move = (event) => {
    const { left, top, width, height } = element.getBoundingClientRect();
    // The same reach whatever the window's shape: measured in its height, from its middle.
    if (locked()) {
      // Some systems now and then report a leap that nobody made.
      if (Math.hypot(event.movementX, event.movementY) < height * 0.6) put(at.x + event.movementX / height * 0.92, at.z + event.movementY / height * 0.92);
    } else put((event.clientX - left - width / 2) / height * 0.92, 0.16 + ((event.clientY - top) / height - 0.36) * 0.92);
    if (on) tell(at);
  };
  async function grab() {
    if (!on || asked || locked() || !element.requestPointerLock || !matchMedia('(any-pointer: fine)').matches) return;
    asked = true;
    // Refused without a click just before, or right after Escape: the next press asks again.
    try { await element.requestPointerLock(); } catch { /* played without it until then */ }
    asked = false;
    if (!on && locked()) release();
  }
  const release = () => { if (locked()) { letting = true; document.exitPointerLock(); } };
  const up = () => { if (!at.hold) return; at.hold = false; if (on) tell(at); };

  element.addEventListener('pointermove', move);
  element.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    if (!locked()) { try { element.setPointerCapture(event.pointerId); } catch { /* it has already left */ } }
    at.hold = true;
    move(event);
    if (event.pointerType === 'mouse') grab();
  });
  element.addEventListener('pointerup', up);
  element.addEventListener('pointercancel', up);
  addEventListener('blur', up);
  element.addEventListener('contextmenu', (event) => event.preventDefault());
  document.addEventListener('pointerlockchange', () => {
    held(locked());
    if (locked()) return;
    up();
    if (on && !letting) lost();
    letting = false;
  });
  addEventListener('keydown', (event) => { if (event.key === 'Escape' && on && !locked()) lost(); });
  return {
    get on() { return on; },
    set on(value) { on = value; at.hold = false; if (on) { tell(at); grab(); } else release(); },
    /** Puts the handle somewhere, as a new match does. */
    place(x, z) { put(x, z); },
  };
}
