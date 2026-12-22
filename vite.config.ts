import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  // Relative paths, so the build works from any GitHub Pages address.
  base: './',
  plugins: [react()],
})
