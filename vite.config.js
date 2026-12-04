import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

function vercelApiDevPlugin() {
  return {
    name: 'vercel-api-dev-middleware',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url || !req.url.startsWith('/api/map-sync')) {
          return next();
        }
        try {
          const urlObj = new URL(req.url, 'http://localhost');
          req.query = Object.fromEntries(urlObj.searchParams.entries());

          if (req.method === 'POST' && req.body === undefined) {
            const chunks = [];
            for await (const chunk of req) {
              chunks.push(chunk);
            }
            const raw = Buffer.concat(chunks).toString('utf8');
            req.body = raw ? JSON.parse(raw) : {};
          }

          res.status = (code) => {
            res.statusCode = code;
            return res;
          };
          res.json = (payload) => {
            if (!res.headersSent) {
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
            }
            res.end(JSON.stringify(payload));
            return res;
          };

          const mod = await server.ssrLoadModule('/api/map-sync.js');
          await mod.default(req, res);
        } catch (err) {
          console.error('[vite-api] Erro em /api/map-sync:', err);
          if (!res.headersSent) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(
              JSON.stringify({ ok: false, error: err?.message || String(err) })
            );
          }
        }
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), vercelApiDevPlugin()],
  server: {
    port: 3000,
    open: true,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom'],
          lucide: ['lucide-react'],
          supabase: ['@supabase/supabase-js'],
          geo: ['./src/data/amazonasData.js'],
          data: [
            './src/data/operacaoAmazonasData.js',
            './src/data/tacticalAssets.js',
            './src/data/efetivoOficial.js',
          ],
        },
      },
    },
    chunkSizeWarningLimit: 700,
  },
});
