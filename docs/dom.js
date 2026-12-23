// Small helpers shared by both pages.
import { splitNames } from './text.js?v=b1db2992';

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

// "Ana i Marko" with the handwritten connector
export function couple(name) {
  const [first, link, second] = splitNames(name);
  return second ? [first, ' ', script(link), ` ${second}`] : [first];
}

// A button with a photo that fades in once it has loaded.
export function tile(src, onclick) {
  const img = make('img', { loading: 'lazy', decoding: 'async', onload: () => img.classList.add('loaded') });
  img.src = src;
  return make('button', { type: 'button', className: 'tile', onclick }, img);
}
