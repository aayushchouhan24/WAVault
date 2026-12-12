import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

// `npm run preview` serves the build with the same security headers as production (vercel.json).
const prodHeaders = Object.fromEntries(
  JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8'))
    .headers.find(h => h.source === '/(.*)').headers.map(h => [h.key, h.value]));

export default defineConfig({
  server: { port: 5173 },
  preview: { port: 4173, headers: prodHeaders },
  build: { target: 'es2022' },
});
