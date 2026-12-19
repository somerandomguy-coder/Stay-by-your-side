// Cloudflare setup: one Worker serving the site and API, one Durable Object per room, a private R2
// bucket for video pieces, and Workers AI for subtitles. Secrets (set with the Cloudflare CLI, or
// .dev.vars locally): SFU_APP_ID, SFU_APP_TOKEN, and optionally TURN_APP_ID, TURN_APP_TOKEN.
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
			// Whisper for subtitles. Locally, set FAKE_AI=1 in .dev.vars to use a stand-in.
			AI: bindings.ai(),
		},
		exports: {
			Room: exports.durableObject({
				storage: "sqlite",
			}),
		},
	},
});
