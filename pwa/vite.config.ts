import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
const local = (path: string) => fileURLToPath(new URL(path, import.meta.url));
export default defineConfig({
  worker:{format:'es'},
  optimizeDeps:{exclude:['@sqlite.org/sqlite-wasm']},
  plugins: [react()],
  base: './',
  server: { fs: { allow: [local('.'), local('../app/src/domain.ts'), local('../app/src/presentation.ts')] } },
  build: { target: 'es2022', sourcemap: false },
});
