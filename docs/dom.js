// Small helpers shared by both pages.
import { splitNames } from './text.js?v=21886ede';

// Inside someone else's page the organizer could be tricked into clicking, so the page stays blank there.
// GitHub Pages cannot send the header that forbids framing.
if (window.top !== window.self) {
  document.documentElement.hidden = true;
  throw new Error('Stranica se ne otvara unutar drugih stranica.');
}

export const $ = (id) => document.getElementById(id);

export function make(tag, props, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}
export const button = (textContent, onclick) => make('button', { type: 'button', textContent, onclick });
export const script = (textContent) => make('em', { textContent });

const still = matchMedia('(prefers-reduced-motion: reduce)');
// The easing is --ease from the style sheet.
export const animate = (el, frames, duration, more) =>
  el.animate(frames, { duration: still.matches ? 0 : duration, easing: 'cubic-bezier(.22, 1, .36, 1)', ...more });

export const inSight = ({ top, bottom }) => bottom > 0 && top < innerHeight;

// A picture of the element stays in its place and fades out, while the page already shows something else.
export function leave(el, place = el.getBoundingClientRect(), home = document.body) {
  if (still.matches || !inSight(place)) return;
  const ghost = el.cloneNode(true);
  ghost.classList.add('ghost');
  ghost.inert = true;
  for (const part of [ghost, ...ghost.querySelectorAll('[id]')]) part.removeAttribute('id');
  for (const img of ghost.querySelectorAll('img')) Object.assign(img, { loading: 'eager', decoding: 'sync' }); // seen at once
  const [left, top, width, height] = [place.left, place.top, place.width, place.height].map((n) => `${n}px`);
  Object.assign(ghost.style, { position: 'fixed', left, top, width, height });
  home.append(ghost);
  animate(ghost, { opacity: [1, 0] }, 300).onfinish = () => ghost.remove();
}

// Runs change() on what is in the box: what it moves glides to its new place, the new fades in and the removed fades out.
// asked: it is the visitor's own doing. What comes by itself must not disturb the photos someone further down is looking at,
// and the browser then keeps them in their place.
export function glide(box, change, { parts = () => box.children, asked = false } = {}) {
  const further = box.getBoundingClientRect().top < 0;
  if (further && !asked) return change();
  const places = () => new Map([...parts()].map((el) => [el, el.getBoundingClientRect()]));
  const before = places();
  change();
  for (const el of parts()) el.getAnimations().find((a) => a.id === 'glide')?.cancel(); // it goes on from where it was
  const after = places();
  // What is far away starts or ends just outside the screen, otherwise it would only flash past.
  const near = ({ top, height }) => Math.max(-height - 100, Math.min(innerHeight + 100, top));
  for (const [el, now] of after) {
    const old = further ? null : before.get(el); // the browser may have moved the page too, so there everything only fades
    if (!inSight(now) && !(old && inSight(old))) continue;
    const at = (place) => `translate(${place.left - now.left}px, ${near(place) - now.top}px)`;
    if (!old) animate(el, { opacity: [0, 1] }, 600);
    else if (old.left !== now.left || old.top !== now.top) animate(el, { transform: [at(old), at(now)] }, 600, { id: 'glide' });
  }
  for (const [el, place] of before) if (further || !after.has(el)) leave(el, place, box.parentElement);
}

// Runs change() and then lets the bar grow to its new height, up or down.
export function extend(bar, change, up) {
  const before = bar.offsetHeight;
  change();
  const grown = bar.offsetHeight - before;
  if (grown <= 0) return;
  animate(bar, { clipPath: [up ? `inset(${grown}px -50px -50px)` : `inset(-50px -50px ${grown}px)`, 'inset(-50px)'] }, 600);
}

// Changes the text, which then fades in.
export function say(el, ...content) {
  const before = el.textContent;
  el.replaceChildren(...content);
  if (el.textContent !== before) animate(el, { opacity: [0, 1] }, 600);
}

// Opens a dialog that the back button closes, as if it were a page of its own. The browser's history remembers how many
// were open. One that is opened from another stands before it in the page, so the first open one is always on top.
const dialogs = () => document.querySelectorAll('dialog[open]');
const remembered = () => history.state?.dialogs ?? 0;
if (remembered()) history.go(-remembered()); // the page was reloaded with a dialog open
export function openDialog(dialog) {
  dialog.showModal();
  history.pushState({ dialogs: dialogs().length }, '');
  dialog.addEventListener('close', () => { if (remembered() > dialogs().length) history.back(); }, { once: true });
}
addEventListener('popstate', () => { while (dialogs().length > remembered()) dialogs()[0].close(); });

// The page's own confirm(). What follows the question stands in a line of its own. Without a yes it only tells something.
export function ask(text, yes) {
  const answer = (label, value, className = '') => Object.assign(button(label, () => dialog.close(value)), { className });
  const dialog = make('dialog', { className: 'ask dark' }, ...text.split('\n').map((line) => make('p', { textContent: line })),
    make('div', { className: 'actions' },
      ...(yes ? [answer('Odustani', ''), answer(yes, 'yes', 'primary')] : [answer('U redu', '')])));
  dialog.setAttribute('aria-label', text);
  document.body.prepend(dialog); // any other dialog may have opened it
  openDialog(dialog);
  return new Promise((done) => dialog.addEventListener('close', () => {
    done(dialog.returnValue === 'yes');
    setTimeout(() => dialog.remove(), 1000); // it is still fading out
  }));
}

// "Ana i Marko" with the handwritten connector
export function couple(name) {
  const [first, link, second] = splitNames(name);
  return second ? [first, ' ', script(link), ` ${second}`] : [first];
}

// Shows a photo that fades in once it has loaded.
export function fadeIn(img, src) {
  if (img.getAttribute('src') === src) return;
  img.classList.add('fades');
  img.classList.remove('loaded');
  img.onload = () => img.classList.add('loaded');
  img.src = src;
}
export function tile(src, onclick) {
  const img = make('img', { loading: 'lazy', decoding: 'async' });
  fadeIn(img, src);
  return make('button', { type: 'button', className: 'tile', onclick }, img);
}
