import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const nhlProxy = {
  target: 'https://api-web.nhle.com',
  changeOrigin: true,
  secure: true,
  followRedirects: true,
  rewrite: (path: string) => path.replace(/^\/nhl-api/, ''),
};

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': { target: 'http://localhost:8080', changeOrigin: true },
      '/nhl-api': nhlProxy,
      '^/grpc/': {
        target: 'http://localhost:8080',
        changeOrigin: true,
      },
    },
  },
  preview: {
    proxy: {
      '/api': { target: 'http://localhost:8080', changeOrigin: true },
      '/nhl-api': nhlProxy,
      '^/grpc/': {
        target: 'http://localhost:8080',
        changeOrigin: true,
      },
    },
  },
});
