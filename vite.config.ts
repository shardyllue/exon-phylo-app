import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  base: process.env.GITHUB_ACTIONS === 'true' ? '/exon-phylo-app/' : '/',
  optimizeDeps: {
    exclude: ['@holmrenser/nj'],
  },
  worker: { format: 'es' },
  plugins: [react(), tailwindcss()],
});
