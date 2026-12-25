import path from "node:path";
import process from "node:process";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const host = process.env.TAURI_DEV_HOST;

/** Только `pnpm tauri dev`: `LEELAUNCHER_DATE=2027-02-28T23:59:30` сдвигает часы страницы. В сборку не попадает. */
function devDate(): Plugin {
	const shift = Date.parse(process.env.LEELAUNCHER_DATE ?? "") - Date.now();
	return {
		name: "dev-date",
		apply: "serve",
		transformIndexHtml: () =>
			Number.isNaN(shift)
				? []
				: [
						{
							tag: "script",
							injectTo: "head-prepend",
							children: `{const D=Date,s=${shift};window.Date=class extends D{constructor(...a){if(a.length)super(...a);else super(D.now()+s)}static now(){return D.now()+s}}}`,
						},
					],
	};
}

export default defineConfig({
	plugins: [react(), tailwindcss(), devDate()],
	resolve: {
		alias: {
			"@": path.resolve(import.meta.dirname, "./src"),
		},
	},
	clearScreen: false,
	server: {
		port: 1420,
		strictPort: true,
		host: host || false,
		hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
		watch: {
			ignored: ["**/src-tauri/**"],
		},
	},
	build: {
		target: "es2022",
	},
});
