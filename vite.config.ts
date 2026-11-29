import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

/**
 * Cross-origin isolation, which SharedArrayBuffer requires: the simulation
 * worker shares node positions with the page through one. Production hosting
 * needs the same two headers; without them the app falls back to postMessage.
 */
const crossOriginIsolation = {
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
};

export default defineConfig({
    plugins: [react()],
    resolve: {
        // Resolves the bare `Graph`, `Utils`, `Render`, `Components` imports
        // via `paths` in tsconfig.json (replacing CRA's `baseUrl: src`).
        tsconfigPaths: true,
    },
    server: {
        port: 3000,
        open: true,
        headers: crossOriginIsolation,
    },
    preview: {
        headers: crossOriginIsolation,
    },
    // The simulation worker is an ES module (it shares code with the app)
    worker: {
        format: "es",
    },
    build: {
        outDir: "build",
    },
    test: {
        environment: "jsdom",
        globals: true,
        setupFiles: "./src/setupTests.ts",
        passWithNoTests: true,
    },
});
