import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const backend = 'http://127.0.0.1:8000'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
  ],
  server: {
    proxy: {
      '/auth': { target: backend },
      '/contacts': { target: backend },
      '/reports': { target: backend },
      '/health': { target: backend },
      '/ws': {
        target: backend,
        ws: true,
      },
    },
  },
})
