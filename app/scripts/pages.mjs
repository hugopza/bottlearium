// The pages that need no app: privacy, terms and licences. The first two say who is responsible, which is not in this public
// repository: it comes from VITE_CONTACT_NAME and VITE_CONTACT_EMAIL when building. Without both, they are not published, nor is
// anything that leads to them (__LEGAL__).
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const app = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, app), 'utf8').replaceAll('\r\n', '\n');
export const legalPages = ['privacitat', 'condicions'];

/** Undefined unless both are there and make sense. */
export function contactOf({ VITE_CONTACT_NAME = '', VITE_CONTACT_EMAIL = '' }) {
  const name = VITE_CONTACT_NAME.trim(), email = VITE_CONTACT_EMAIL.trim();
  return name && /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(email) ? { name, email } : undefined;
}

const escape = (text) => text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
export const legalPage = (page, { name, email }) => read(`legal/${page}.html`).replaceAll('{{name}}', () => escape(name)).replaceAll('{{email}}', () => escape(email));

const line = '-'.repeat(70);
/** Of every package that the app depends on, also through others: more than what ends up in it, and never less. */
export function licences() {
  const { packages } = JSON.parse(read('package-lock.json')), found = new Set();
  const visit = (path) => {
    for (const name of Object.keys(packages[path].dependencies ?? {})) {
      let from = path, next;
      while (!packages[next = `${from && `${from}/`}node_modules/${name}`]) from = from.slice(0, Math.max(0, from.lastIndexOf('/node_modules/')));
      if (!found.has(next)) { found.add(next); visit(next); }
    }
  };
  visit('');
  const mit = read('node_modules/react/LICENSE').split('\n\n').slice(2).join('\n\n').trim();
  const more = read('legal/more-licences.txt').replaceAll('{{MIT}}', mit);
  const texts = [...found].filter((path) => !/@types\/|undici-types/.test(path)).sort().flatMap((path) => {
    const name = path.split('node_modules/').at(-1), folder = new URL(`${path}/`, app);
    const files = existsSync(folder) ? readdirSync(folder).filter((file) => /^(licen[cs]e|copying|notice)/i.test(file)) : [];
    if (files.length) return [`${name} ${packages[path].version} (${packages[path].license})\n\n${files.map((file) => read(`${path}/${file}`).trim()).join('\n\n')}`];
    if (!more.includes(name)) throw new Error(`No licence text for ${name}: add it to legal/more-licences.txt`);
    return [];
  });
  return `Software and models included in Bottlearium, with their licences\n\n${[...texts, more.trim()].join(`\n\n${line}\n\n`)}\n`;
}

/** For Vite. */
export function pages(contact) {
  const published = contact ? legalPages : [];
  return {
    name: 'pages',
    generateBundle() {
      for (const page of published) this.emitFile({ type: 'asset', fileName: `${page}.html`, source: legalPage(page, contact) });
      this.emitFile({ type: 'asset', fileName: 'llicencies.txt', source: licences() });
    },
    closeBundle() {
      if (!contact) console.warn('\n*** NOT READY FOR THE PUBLIC: VITE_CONTACT_NAME or VITE_CONTACT_EMAIL is missing or wrong. ***\n'
        + 'The privacy and terms pages are not published, nor their links, the 18+ line and its confirmation. The rest is as always.\n');
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const page = request.url.split('?')[0].slice(1);
        if (published.includes(page)) response.setHeader('content-type', 'text/html; charset=utf-8').end(legalPage(page, contact));
        else if (page === 'llicencies.txt') response.setHeader('content-type', 'text/plain; charset=utf-8').end(licences());
        else next();
      });
    },
  };
}
