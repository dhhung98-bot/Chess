import { defineConfig } from 'cf/config';

const customDomain = process.env.CHESS_CUSTOM_DOMAIN ?? 'gb10vip.com';

export default defineConfig({
  worker: {
    name: 'chess-endgame-web',
    compatibilityDate: '2026-11-28',
    workersDev: true,
    previewUrls: false,
    domains: customDomain ? [...new Set([customDomain, 'chess.gb10vip.com'])] : [],
  },
});
