// The money: play money of this game's own, drawn when the page loads. Not a copy of any real note.
export const VALUES = [1, 2, 5, 10, 20, 50];
const WIDE = 1024, TALL = 433;
const INKS = ['#24452f', '#5a3420', '#4b2358', '#7a3a0c', '#123f63', '#7c1430'];
const TINTS = ['#dfe6cf', '#ecdcc6', '#e6d5ea', '#f3dcb9', '#cfe2ea', '#f2d2d0'];

function rosette(c, x, y, r, petals, turns, depth, width = 0.8) {
  c.lineWidth = width;
  for (let k = 0; k < turns; k++) {
    c.beginPath();
    for (let i = 0; i <= 360; i++) {
      const a = i / 360 * Math.PI * 2, q = r * (1 - depth / 2 + depth / 2 * Math.cos(petals * a + k / turns * Math.PI * 2)) * (0.72 + 0.28 * k / turns);
      c.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q);
    }
    c.stroke();
  }
}
function waves(c, x0, y0, x1, y1, rows, high, rate) {
  c.lineWidth = 0.7;
  for (let k = 0; k < rows; k++) {
    c.beginPath();
    for (let x = x0; x <= x1; x += 4) {
      const t = (x - x0) / (x1 - x0);
      c.lineTo(x, y0 + (y1 - y0) * k / (rows - 1) + Math.sin(t * rate + k * 0.35) * high * Math.sin(t * Math.PI));
    }
    c.stroke();
  }
}
/** The hero of the note: an open hand, shaded with lines like an engraving. */
function palm(c, x, y, s, ink, paper) {
  c.save(); c.translate(x, y); c.scale(s, s);
  const shape = new Path2D();
  const finger = (ax, ay, bx, by, r) => { const a = Math.atan2(by - ay, bx - ax); shape.moveTo(ax + Math.sin(a) * r * 0.8, ay - Math.cos(a) * r * 0.8); shape.lineTo(bx + Math.sin(a) * r, by - Math.cos(a) * r); shape.arc(bx, by, r, a - Math.PI / 2, a + Math.PI / 2); shape.lineTo(ax - Math.sin(a) * r * 0.8, ay + Math.cos(a) * r * 0.8); shape.closePath(); };
  shape.moveTo(27, 5); shape.arc(0, 5, 27, 0, Math.PI * 2);
  finger(-19, 8, -44, -15, 8); finger(-16, -10, -27, -50, 7.6); finger(-5, -14, -6, -61, 7.8); finger(8, -14, 13, -57, 7.6); finger(18, -7, 32, -43, 7.2);
  shape.moveTo(-12, 25); shape.lineTo(-3, 62); shape.lineTo(3, 62); shape.lineTo(12, 25); shape.closePath();
  c.fillStyle = paper; c.strokeStyle = ink; c.lineWidth = 5; c.lineJoin = 'round'; c.stroke(shape); c.fill(shape, 'nonzero');
  c.clip(shape, 'nonzero');
  c.lineWidth = 0.8;
  for (let i = -90; i < 90; i += 2.6) { c.beginPath(); for (let t = -80; t <= 80; t += 5) c.lineTo(t, i + t * 0.45 + Math.sin(t * 0.06 + i * 0.05) * 5); c.globalAlpha = 0.35 + 0.5 * Math.max(0, i / 90); c.stroke(); }
  c.globalAlpha = 1; c.restore();
}

function side(value, kind, back) {
  const canvas = new OffscreenCanvas(WIDE, TALL), c = canvas.getContext('2d');
  const ink = INKS[kind], paper = TINTS[kind];
  const serif = 'Georgia, "Times New Roman", serif';
  c.fillStyle = paper; c.fillRect(0, 0, WIDE, TALL);
  const glow = c.createRadialGradient(WIDE / 2, TALL / 2, 20, WIDE / 2, TALL / 2, 520);
  glow.addColorStop(0, '#fffdf0aa'); glow.addColorStop(1, `${ink}22`);
  c.fillStyle = glow; c.fillRect(0, 0, WIDE, TALL);
  c.strokeStyle = ink; c.fillStyle = ink;
  c.globalAlpha = 0.30; waves(c, 40, 50, WIDE - 40, TALL - 50, 44, 26, 22 + kind * 3); c.globalAlpha = 1;
  // The border: a dark frame with a chain of small rosettes.
  c.lineWidth = 34; c.globalAlpha = back ? 0.85 : 0.75; c.strokeRect(33, 33, WIDE - 66, TALL - 66); c.globalAlpha = 1;
  c.strokeStyle = paper;
  for (let x = 58; x < WIDE - 40; x += 28.4) for (const y of [33, TALL - 33]) rosette(c, x, y, 12, 6, 2, 0.6, 1.1);
  for (let y = 62; y < TALL - 50; y += 28) for (const x of [33, WIDE - 33]) rosette(c, x, y, 12, 6, 2, 0.6, 1.1);
  c.strokeStyle = ink; c.lineWidth = 2.5; c.strokeRect(54, 54, WIDE - 108, TALL - 108); c.lineWidth = 1; c.strokeRect(12, 12, WIDE - 24, TALL - 24);
  // Its worth in every corner.
  c.textAlign = 'center'; c.textBaseline = 'middle';
  for (const [x, y] of [[92, 88], [WIDE - 92, 88], [92, TALL - 88], [WIDE - 92, TALL - 88]]) {
    c.fillStyle = ink; c.beginPath(); c.arc(x, y, 46, 0, 7); c.fill();
    c.strokeStyle = paper; rosette(c, x, y, 43, 12, 4, 0.35);
    c.fillStyle = paper; c.font = `bold ${value > 9 ? 47 : 56}px ${serif}`; c.fillText(value, x, y + 3);
  }
  c.strokeStyle = ink; c.fillStyle = ink;
  if (back) {
    rosette(c, WIDE / 2, TALL / 2, 150, 16, 14, 0.42); rosette(c, WIDE / 2 - 235, TALL / 2, 82, 10, 9, 0.5); rosette(c, WIDE / 2 + 235, TALL / 2, 82, 10, 9, 0.5);
    c.fillStyle = paper; c.beginPath(); c.ellipse(WIDE / 2, TALL / 2, 96, 66, 0, 0, 7); c.fill(); c.lineWidth = 3; c.stroke();
    c.fillStyle = ink; c.font = `bold 92px ${serif}`; c.fillText(value, WIDE / 2, TALL / 2 + 5);
    c.font = `bold 25px ${serif}`; c.fillText('IN STICK WE TRUST', WIDE / 2, 82); c.fillText('FINDERS · KEEPERS', WIDE / 2, TALL - 80);
  } else {
    c.save(); c.beginPath(); c.ellipse(WIDE / 2, TALL / 2 + 8, 112, 138, 0, 0, 7); c.fillStyle = paper; c.fill(); c.lineWidth = 7; c.stroke(); c.clip();
    c.globalAlpha = 0.75; for (let y = 60; y < TALL; y += 4) { c.lineWidth = 1.5; c.beginPath(); c.moveTo(380, y); c.lineTo(644, y); c.stroke(); } c.globalAlpha = 1;
    palm(c, WIDE / 2, TALL / 2 + 24, 1.72, ink, paper); c.restore();
    c.lineWidth = 1.5; c.beginPath(); c.ellipse(WIDE / 2, TALL / 2 + 8, 121, 147, 0, 0, 7); c.stroke();
    rosette(c, 246, TALL / 2 + 10, 74, 14, 10, 0.4); rosette(c, WIDE - 246, TALL / 2 + 10, 74, 14, 10, 0.4);
    c.fillStyle = paper; for (const x of [246, WIDE - 246]) { c.beginPath(); c.arc(x, TALL / 2 + 10, 41, 0, 7); c.fill(); c.lineWidth = 2; c.stroke(); }
    c.fillStyle = ink; c.font = `bold 54px ${serif}`; c.fillText(value, 246, TALL / 2 + 13);
    c.font = `italic 29px ${serif}`; c.fillText('S', WIDE - 246, TALL / 2 + 12);
    c.font = `bold 27px ${serif}`; c.fillText('SLAP TENDER', 268, 88); c.fillText('PLAY MONEY', WIDE - 268, 88);
    const word = { 1: 'ONE', 2: 'TWO', 5: 'FIVE', 10: 'TEN', 20: 'TWENTY', 50: 'FIFTY' }[value];
    c.font = `bold 31px ${serif}`; c.fillText(word, 268, TALL - 84); c.fillText('SLAPS', WIDE - 268, TALL - 84);
    c.fillStyle = '#a3221c'; c.font = 'bold 19px "Courier New", monospace';
    const number = `SH ${String(70514 * (kind + 3)).padStart(8, '0')} ${'ABCDEF'[kind]}`; c.fillText(number, 268, 130); c.fillText(number, WIDE - 268, TALL - 126);
  }
  // Handled paper: faint stains, folds and lighter edges.
  for (let i = 0; i < 26; i++) { const x = (i * 397 + kind * 211) % WIDE, y = (i * 263 + kind * 97) % TALL, r = 20 + i * 5 % 90, g = c.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, i % 2 ? '#6b4a1a14' : '#ffffff18'); g.addColorStop(1, '#0000'); c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2); }
  for (const x of [WIDE / 2, WIDE / 4]) { const g = c.createLinearGradient(x - 5, 0, x + 5, 0); g.addColorStop(0, '#0000'); g.addColorStop(0.45, '#5a401a22'); g.addColorStop(0.55, '#fff6'); g.addColorStop(1, '#0000'); c.fillStyle = g; c.fillRect(x - 5, 0, 10, TALL); }
  return canvas;
}
/** Front and back of every value, in the order of VALUES. */
export function moneyPictures() { return VALUES.flatMap((value, kind) => [side(value, kind, false), side(value, kind, true)]); }
export { WIDE, TALL };
