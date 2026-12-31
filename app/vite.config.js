import { defineConfig, loadEnv } from 'vite';
import { contactOf, pages } from './scripts/pages.mjs';

export default defineConfig(({ mode }) => {
  const contact = contactOf(loadEnv(mode, import.meta.dirname, 'VITE_CONTACT_'));
  return { define: { __LEGAL__: JSON.stringify(Boolean(contact)) }, plugins: [pages(contact)] };
});
