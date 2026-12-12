import { defineConfig } from 'vite';

export default defineConfig(({ command }) => ({
    /* The GitHub Pages project site lives under /chess-bot/; dev stays at root. */
    base: command === 'build' ? '/chess-bot/' : '/',
    server: {
        host: true,
        port: 8_123,
        strictPort: true,
        allowedHosts: true,
    },
    test: {
        environment: 'node',
        include: ['test/**/*.test.js'],
    },
}));
