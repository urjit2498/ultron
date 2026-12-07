import { defineConfig, devices } from "@playwright/test";

// End-to-end tests run against a production build with throwaway test values. No real Google, Gemini,
// ElevenLabs or database is touched: the database URL is unreachable and every /api call the UI makes is
// answered by mocks inside the tests. Set PLAYWRIGHT_CHROMIUM_PATH to use an already-installed Chromium.
export const E2E_PORT = 3210;
export const E2E_ENV = {
  AUTH_SECRET: "e2e-test-secret-e2e-test-secret-0123456789",
  GOOGLE_CLIENT_ID: "e2e-client",
  GOOGLE_CLIENT_SECRET: "e2e-client-secret",
  ALLOWED_GOOGLE_ACCOUNT: "owner@example.test",
  DATABASE_URL: "postgres://e2e:e2e@127.0.0.1:1/e2e",
  ULTRON_CHAT_MODEL: "e2e-model",
  GOOGLE_GENERATIVE_AI_API_KEY: "e2e-key",
  ELEVENLABS_API_KEY: "e2e-key",
  ELEVENLABS_VOICE_ID: "JBFqnCBsd6RMkjVDRZzb",
  ELEVENLABS_TTS_MODEL: "e2e-tts",
  ELEVENLABS_STT_MODEL: "e2e-stt",
};

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  globalSetup: "./e2e/global-setup.ts",
  use: {
    baseURL: `http://127.0.0.1:${E2E_PORT}`,
    storageState: "e2e/.auth/owner.json",
    trace: "off",
    launchOptions: { executablePath },
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, launchOptions: { executablePath } } },
    { name: "phone", use: { ...devices["Pixel 7"], launchOptions: { executablePath } } },
  ],
  webServer: {
    command: `npx next start -p ${E2E_PORT}`,
    url: `http://127.0.0.1:${E2E_PORT}/signin`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: E2E_ENV,
  },
});
