import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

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
