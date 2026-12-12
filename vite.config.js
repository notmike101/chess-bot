import { defineConfig } from 'vite';

export default defineConfig({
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
});
