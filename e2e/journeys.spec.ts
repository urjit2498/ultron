import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/** Answers /api/chat with a scripted NDJSON stream, the way the brain does. */
async function mockChat(page: Page, events: object[], onRequest?: (body: Record<string, unknown>) => void) {
  await page.route("**/api/chat", async (route) => {
    onRequest?.(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: "application/x-ndjson", body: events.map((e) => JSON.stringify(e)).join("\n") + "\n" });
  });
}

async function ask(page: Page, text: string) {
  await page.getByRole("button", { name: "Type instead" }).click();
  await page.getByLabel("Type to ULTRON").fill(text);
  await page.getByRole("button", { name: "Ask" }).click();
}

test.describe("signed out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("pages redirect to sign-in and the API refuses", async ({ page, request }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/signin$/);
    await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
    expect((await request.post("/api/chat", { data: { message: "hi" } })).status()).toBe(401);
  });

  test("sign-in is accessible", async ({ page }) => {
    await page.goto("/signin");
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(results.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
  });
});

test("home is voice-first: orb, no chat bubbles, typed fallback", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Start talking to ULTRON" })).toBeVisible();
  await expect(page.getByText("Tap the orb to talk")).toBeVisible();
  await expect(page.locator("textarea")).toHaveCount(0);
});

test("a typed question streams a caption and lands in History", async ({ page }) => {
  await mockChat(page, [
    { type: "conversation", id: "11111111-1111-4111-8111-111111111111" },
    { type: "tool", name: "get_travel_info", status: "ran", description: "Check the route to Kalupur Railway Station" },
    { type: "text", delta: "Kalupur Railway Station is about eleven kilometres away, " },
    { type: "text", delta: "roughly fifteen minutes by car." },
    { type: "done" },
  ]);
  await page.goto("/");
  await ask(page, "How far is Kalupur Railway Station?");
  await expect(page.getByText("roughly fifteen minutes by car")).toBeVisible();
  await page.getByRole("button", { name: /History/ }).click();
  const history = page.getByRole("dialog", { name: "Conversation history" });
  await expect(history.getByText("How far is Kalupur Railway Station?")).toBeVisible();
  await expect(history.getByText(/eleven kilometres/)).toBeVisible();
});

test("a write action waits for approval and runs only after Approve", async ({ page }) => {
  let decided: unknown = null;
  await mockChat(page, [
    { type: "conversation", id: "22222222-2222-4222-8222-222222222222" },
    { type: "approval", id: "33333333-3333-4333-8333-333333333333", tool: "calendar_create_event", description: 'Add "Lunch with Raj" to your calendar on Fri 11 Dec, 13:00–14:00' },
    { type: "text", delta: "Shall I add lunch with Raj on Friday at one?" },
    { type: "done" },
  ]);
  await page.route("**/api/approvals/*", async (route) => {
    decided = route.request().postDataJSON();
    await route.fulfill({ json: { status: "executed", message: 'Done. "Lunch with Raj" is on your calendar for Fri 11 Dec, 13:00.' } });
  });
  await page.goto("/");
  await ask(page, "Book lunch with Raj on Friday at 1");
  const card = page.getByRole("dialog", { name: "Confirm action" });
  await expect(card.getByText('Add "Lunch with Raj"')).toBeVisible();
  expect(decided).toBeNull();
  await card.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText(/is on your calendar for Fri 11 Dec/)).toBeVisible();
  expect(decided).toEqual({ decision: "approve" });
  await expect(card).toHaveCount(0);
});

test("a typed 'no' rejects the pending action", async ({ page }) => {
  let decided: unknown = null;
  await mockChat(page, [
    { type: "conversation", id: "44444444-4444-4444-8444-444444444444" },
    { type: "approval", id: "55555555-5555-4555-8555-555555555555", tool: "calendar_move_event", description: 'Move "Standup" to Fri 11 Dec, 16:00' },
    { type: "text", delta: "Move standup to four?" },
    { type: "done" },
  ]);
  await page.route("**/api/approvals/*", async (route) => {
    decided = route.request().postDataJSON();
    await route.fulfill({ json: { status: "rejected", message: "Okay, I won't do that." } });
  });
  await page.goto("/");
  await ask(page, "Move standup to 4pm");
  await expect(page.getByRole("dialog", { name: "Confirm action" })).toBeVisible();
  await page.getByLabel("Type to ULTRON").fill("nahi");
  await page.getByRole("button", { name: "Ask" }).click();
  await expect(page.getByText("Okay, I won't do that.")).toBeVisible();
  expect(decided).toEqual({ decision: "reject" });
});

test.describe("with location granted", () => {
  test.use({ geolocation: { latitude: 23.0734, longitude: 72.6266 }, permissions: ["geolocation"] });

  test("the turn carries the device location", async ({ page }) => {
    let body: Record<string, unknown> | null = null;
    await mockChat(page, [{ type: "conversation", id: "66666666-6666-4666-8666-666666666666" }, { type: "text", delta: "You are near the airport." }, { type: "done" }], (b) => (body = b));
    await page.goto("/");
    await ask(page, "Where am I?");
    await expect(page.getByText("You are near the airport.")).toBeVisible();
    expect(body).toMatchObject({ location: { latitude: 23.0734, longitude: 72.6266 } });
  });
});

test("model errors are shown plainly, not as a broken screen", async ({ page }) => {
  await mockChat(page, [{ type: "conversation", id: "77777777-7777-4777-8777-777777777777" }, { type: "error", message: "The model is slow to respond right now. Try again." }]);
  await page.goto("/");
  await ask(page, "Hello");
  await expect(page.getByRole("alert").filter({ hasText: "The model is slow to respond" })).toBeVisible();
});

for (const path of ["/", "/activity", "/skills", "/calls", "/meetings", "/reports", "/memory", "/settings", "/offline"]) {
  test(`${path} renders without horizontal scrolling and has no serious accessibility issues`, async ({ page }) => {
    const response = await page.goto(path);
    expect(response?.status()).toBeLessThan(500);
    await expect(page.locator("h1:visible, [role=img]:visible").first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
    expect(serious).toEqual([]);
  });
}

test("a quick command asks ULTRON straight away", async ({ page }) => {
  let body: Record<string, unknown> | null = null;
  await mockChat(page, [{ type: "conversation", id: "88888888-8888-4888-8888-888888888888" }, { type: "text", delta: "Your calendar isn't connected yet." }, { type: "done" }], (b) => (body = b));
  await page.goto("/");
  await page.getByRole("button", { name: /Plan my day/ }).first().click();
  await expect(page.getByText("Your calendar isn't connected yet.")).toBeVisible();
  expect(body).toMatchObject({ message: "What's my plan for today?" });
});
