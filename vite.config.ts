import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

// Відносний base: збірка працює з будь-якої підпапки (GitHub Pages).
// Режим phone: HTTPS із самопідписаним сертифікатом для перевірки в домашній мережі,
// бо гіроскоп в iOS доступний лише на HTTPS.
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: mode === 'phone' ? [basicSsl()] : [],
  build: { target: 'es2022' },
}));
