// Secrets and test-only settings that `wrangler types` can't see.
interface Env {
  SFU_APP_ID?: string;
  SFU_APP_TOKEN?: string;
  /** Comma-separated ids of the rooms allowed to use live video, or "*" locally. Empty means none. */
  LIVE_ROOMS?: string;
  TURN_APP_ID?: string;
  TURN_APP_TOKEN?: string;
  /** "1" only in tests: lets tests move the room's clock. */
  TEST_CLOCK?: string;
  /** "1" to use a stand-in for Whisper (tests, cloud sessions, local dev without login). */
  FAKE_AI?: string;
}
