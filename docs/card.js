// The table card with the couple's names, the date and the QR code.
import { dateText, splitNames } from './text.js?v=bfb23dcd';
import qrcode from './vendor/qrcode.js';

const INK = '#1a1917';
const PAPER = '#f3eee5';
export const CARD = { width: 1748, height: 2480 }; // A5 at 300 dpi; the same file prints as A6

// Breaks a long title into two lines at the space closest to its middle.
function halves(text) {
  const spaces = [...text].flatMap((c, i) => (c === ' ' ? [i] : []));
  if (!spaces.length) return [text];
  const at = spaces.reduce((a, b) => (Math.abs(b - text.length / 2) < Math.abs(a - text.length / 2) ? b : a));
  return [text.slice(0, at), text.slice(at + 1)];
}

export function drawQr(ctx, text, x, y, size) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const cell = 2 * Math.floor(size / n / 2); // whole pixels, also at half size, keep the edges sharp for scanners
  const start = Math.round((size - cell * n) / 2);
  for (let row = 0; row < n; row++)
    for (let col = 0; col < n; col++)
      if (qr.isDark(row, col)) ctx.fillRect(x + start + col * cell, y + start + row * cell, cell, cell);
}

export async function drawCard(canvas, { name, date, url, scale = 1 }) {
  // Canvas text does not wait for web fonts by itself.
  await Promise.all(['Ruthie', '"Instrument Serif"', 'Figtree'].map((f) => document.fonts.load(`40px ${f}`, 'aščćžđ')));
  const { width: W, height: H } = CARD;
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  const mid = W / 2;
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(26, 25, 23, .38)';
  ctx.lineWidth = 3;
  ctx.strokeRect(76, 76, W - 152, H - 152);
  ctx.fillStyle = INK;
  ctx.textBaseline = 'alphabetic';

  const label = (text, y) => {
    ctx.font = '500 38px Figtree';
    ctx.letterSpacing = '9px';
    ctx.textAlign = 'center';
    ctx.fillText(text, mid + 4, y);
    const half = ctx.measureText(text).width / 2;
    ctx.letterSpacing = '0px';
    ctx.fillRect(mid - half - 170, y - 14, 130, 3);
    ctx.fillRect(mid + half + 40, y - 14, 130, 3);
  };
  label((dateText(date) || 'Naše vjenčanje').toUpperCase(), 286);

  // Each line is a list of [text, isScript]; the whole block shrinks until the longest line fits.
  const [first, link, second] = splitNames(name);
  const lines = second ? [[[first, false]], [[link, true], [second, false]]] : halves(first).map((text) => [[text, false]]);
  const font = (script, size) => (script ? `${size * 1.7}px Ruthie` : `${size}px "Instrument Serif"`);
  const measure = (line, size) => line.reduce((sum, [text, script], i) => {
    ctx.font = font(script, size);
    return sum + ctx.measureText(text).width + (i ? size * 0.2 : 0);
  }, 0);
  let size = 330;
  while (size > 90 && Math.max(...lines.map((line) => measure(line, size))) > W - 380) size -= 4;
  ctx.textAlign = 'left';
  const gap = size * 0.98;
  let y = 720 - ((lines.length - 1) * gap) / 2 + size * 0.24;
  for (const line of lines) {
    let x = mid - measure(line, size) / 2;
    for (const [text, script] of line) {
      ctx.font = font(script, size);
      ctx.fillText(text, x, y);
      x += ctx.measureText(text).width + size * 0.2;
    }
    y += gap;
  }

  drawQr(ctx, url, mid - 410, 1110, 820);

  ctx.textAlign = 'left';
  const invite = [['Podijelite s nama svoj ', '96px "Instrument Serif"'], ['pogled', '142px Ruthie'], ['.', '96px "Instrument Serif"']];
  const widths = invite.map(([text, f]) => { ctx.font = f; return ctx.measureText(text).width; });
  let left = mid - widths.reduce((a, b) => a + b) / 2;
  invite.forEach(([text, f], i) => {
    ctx.font = f;
    ctx.fillText(text, left + (i ? 10 : 0), 2076);
    left += widths[i];
  });
  ctx.textAlign = 'center';
  ctx.font = '400 43px Figtree';
  ctx.fillText('Usmjerite kameru mobitela na kod i dodajte slike.', mid, 2214);
  ctx.fillText('Bez aplikacije i bez prijave.', mid, 2276);
  return canvas;
}
