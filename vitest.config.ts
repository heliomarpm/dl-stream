import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
	resolve: {
		alias: {
			"@": fileURLToPath(new URL("./src", import.meta.url)),
		},
	},
	test: {
		globals: true,
		environment: "node",
		include: ["test/**/*.test.ts"],
		coverage: {
			reporter: ["text", "text-summary", "lcov", "json-summary", "json"],
			reportsDirectory: "./coverage",
			include: ["src"],
			exclude: ["src/**/*.d.ts"],
		},
	},
});
