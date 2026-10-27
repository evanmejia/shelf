import { defineConfig } from 'vite'

// I build straight into pb/pb_public so PocketBase (which serves static files
// from next to its binary) can serve the whole app itself
export default defineConfig({
  build: {
    outDir: 'pb/pb_public',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    // I proxy the API, admin and realtime routes so dev runs on a single origin
    proxy: {
      '/api': { target: 'http://127.0.0.1:8090', ws: true },
      '/_': { target: 'http://127.0.0.1:8090' },
    },
  },
})
