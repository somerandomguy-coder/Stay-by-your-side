// Cloudflare setup: one Worker serving the site and API, one Durable Object per room, a private R2
// bucket for video pieces, and Workers AI for subtitles. Secrets (set with the Cloudflare CLI, or
// .dev.vars locally): SFU_APP_ID, SFU_APP_TOKEN, LIVE_ROOMS (the only rooms allowed live video), and optionally TURN_APP_ID, TURN_APP_TOKEN.
import { bindings, defineConfig, exports } from "cf/config";

export default defineConfig({
	worker: {
		name: "stay-by-your-side",
		compatibilityDate: "2026-12-01",
		entrypoint: "worker/index.ts",
		observability: {
			enabled: true,
		},
		assets: {
			notFoundHandling: "single-page-application",
			runWorkerFirst: [
				"/api/*",
			],
		},
		env: {
			VIDEOS: bindings.r2({
				name: "stay-by-your-side-videos",
			}),
			ROOM: bindings.durableObject({
				worker: "stay-by-your-side",
				exportName: "Room",
			}),
			// One object for the whole site: refuses uploads, speech and live video before they cost money.
			BUDGET: bindings.durableObject({
				worker: "stay-by-your-side",
				exportName: "Budget",
			}),
			// Whisper for subtitles. Locally a stand-in replaces it, unless you run with CF_REMOTE=1.
			AI: bindings.ai({ dev: { remote: true } }),
		},
		exports: {
			Room: exports.durableObject({
				storage: "sqlite",
			}),
			Budget: exports.durableObject({
				storage: "sqlite",
			}),
		},
	},
});
