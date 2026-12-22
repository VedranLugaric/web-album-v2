// GitHub Pages lets browsers keep files for ten minutes, and an ordinary reload renews only the page itself. With a
// version in the address of every script and style, that reload brings all of them, never a mix of old and new.
// Run after every change in docs/ (npm run stamp). A test notices when it was forgotten.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const docs = new URL('docs/', import.meta.url);

// [file, its text with the version made from the contents of all the files]
export function stamped() {
  const files = fs.readdirSync(docs).filter((file) => /\.(html|js|css)$/.test(file)).sort();
  const texts = files.map((file) => fs.readFileSync(new URL(file, docs), 'utf8').replace(/\?v=\w*/g, '?v='));
  const version = createHash('sha256').update(texts.join('').replaceAll('\r', '')).digest('hex').slice(0, 8);
  return files.map((file, i) => [file, texts[i].replaceAll('?v=', `?v=${version}`)]);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [file, text] of stamped()) fs.writeFileSync(new URL(file, docs), text);
}
