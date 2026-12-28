#!/usr/bin/env node
// Builds a Search Console link that loads URLs into the GSC Indexador queue.
// Usage: node bin/enlace.mjs <property> [url ...]   (or URLs on stdin, one per line)
//   property: sc-domain:example.com  |  https://example.com/
import { readFileSync } from 'node:fs';

const [prop, ...args] = process.argv.slice(2);
if (!prop) {
  console.error('Uso: node bin/enlace.mjs <sc-domain:dominio | https://dominio/> [url ...]  (o URLs por stdin)');
  process.exit(1);
}
const urls = (args.length ? args : readFileSync(0, 'utf8').split(/\s+/))
  .map((u) => u.trim())
  .filter((u) => /^https?:\/\//.test(u));
if (!urls.length) {
  console.error('No hay URLs.');
  process.exit(1);
}
const link =
  'https://search.google.com/search-console?resource_id=' + encodeURIComponent(prop) +
  '#gsci=' + encodeURIComponent([...new Set(urls)].join('\n'));
console.log(link);
