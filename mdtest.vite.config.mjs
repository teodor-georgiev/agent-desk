import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    ssr: 'mdtest-entry.tsx',
    outDir: '.mdtest-dist',
    emptyOutDir: false,
    rollupOptions: {
      output: { entryFileNames: 'entry.mjs', format: 'es' }
    }
  }
})
