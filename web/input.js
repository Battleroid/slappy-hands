// The mouse (or a finger) as the handle: where it points on the player's side of the table, and the button.
export function watchPointer(element, tell) {
  const at = { x: 0, z: 0.42, hold: false };
  let on = false;
  const move = (event) => {
    const { left, top, width, height } = element.getBoundingClientRect();
    // The same reach whatever the window's shape: measured in its height, from its middle.
    const across = (event.clientX - left - width / 2) / height, down = (event.clientY - top) / height;
    at.x = Math.max(-0.4, Math.min(0.4, across * 0.92));
    at.z = Math.max(0.16, Math.min(0.74, 0.16 + (down - 0.36) * 0.92));
    if (on) tell(at);
  };
  element.addEventListener('pointermove', (event) => { for (const e of event.getCoalescedEvents?.().slice(-1) ?? []) move(e); move(event); });
  element.addEventListener('pointerdown', (event) => { if (event.button !== 0) return; try { element.setPointerCapture(event.pointerId); } catch { /* it has already left */ } at.hold = true; move(event); });
  const up = () => { if (!at.hold) return; at.hold = false; if (on) tell(at); };
  element.addEventListener('pointerup', up);
  element.addEventListener('pointercancel', up);
  addEventListener('blur', up);
  element.addEventListener('contextmenu', (event) => event.preventDefault());
  return { set on(value) { on = value; at.hold = false; if (on) tell(at); } };
}
