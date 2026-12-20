import path from "node:path";
import { defineConfig } from "@rspress/core";
import { pluginTypeDoc } from "@rspress/plugin-typedoc";

const communitySidebar = [
	{
		text: "Community",
		items: [
			{ text: "Contributing Guide", link: "/CONTRIBUTING" },
			{ text: "Code of Conduct", link: "/CODE_OF_CONDUCT" },
			{ text: "Coverage", link: "/coverage" },
			{ text: "License", link: "/license" },
		],
	},
];

export default defineConfig({
	root: path.join(import.meta.dirname, "docs"),
	outDir: "doc_build",
	title: "@heliomarpm/dl-stream",
	description: "Simple Node.js library for queuing concurrent HTTP stream downloads with zero runtime dependencies",
	icon: "/logo.svg",
	logo: "/logo.svg",
	logoText: "dl-stream",
	llms: false,
	base: "/dl-stream/",
	route: {
		exclude: ["COVERAGE.md"],
	},
	themeConfig: {
		nav: [
			{ text: "Guide", link: "/guide/getting-started", activeMatch: "/guide/" },
			{ text: "API", link: "/api/", activeMatch: "/api/" },
			{
				text: "Community",
				items: [
					{ text: "Contributing Guide", link: "/CONTRIBUTING" },
					{ text: "Code of Conduct", link: "/CODE_OF_CONDUCT" },
					{ text: "Coverage", link: "/coverage" },
					{ text: "License", link: "/license" },
				],
			},
			{
				text: "Links",
				items: [
					{ text: "Live Demo", link: "https://dl-stream.vercel.app" },
					{ text: "npm", link: "https://www.npmjs.com/package/@heliomarpm/dl-stream" },
					{ text: "Releases", link: "https://github.com/heliomarpm/dl-stream/releases" },
				],
			},
		],
		sidebar: {
			"/CONTRIBUTING": communitySidebar,
			"/CODE_OF_CONDUCT": communitySidebar,
			"/coverage": communitySidebar,
			"/license": communitySidebar,
		},
		socialLinks: [
			{
				icon: "github",
				mode: "link",
				content: "https://github.com/heliomarpm/dl-stream",
			},
		],
		editLink: {
			docRepoBaseUrl: "https://github.com/heliomarpm/dl-stream/tree/main/docs",
			text: "Edit this page on GitHub",
		},
		footer: {
			message: "Released under the MIT License.",
		},
	},
	plugins: [
		pluginTypeDoc({
			entryPoints: [path.join(import.meta.dirname, "src/index.ts")],
			outDir: "api",
		}),
	],
});
