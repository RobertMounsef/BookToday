import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { demoRacePlugin } from './demoRace';

export default defineConfig({
  plugins: [react(), demoRacePlugin()],
  server: {
    port: 5173,
    proxy: {
      '/v1': 'http://localhost:3000',
    },
  },
});
