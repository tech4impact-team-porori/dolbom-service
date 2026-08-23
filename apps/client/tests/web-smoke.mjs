/** Browser smoke test for the development-only Phase 1 authentication flow. */

const playwrightModule = process.env.CODEX_PLAYWRIGHT_PATH || "playwright";
const { chromium } = await import(playwrightModule);

const baseUrl = process.env.DARORI_WEB_URL || "http://127.0.0.1:8081";
const password = process.env.SEED_DEMO_PASSWORD;
if (!password) throw new Error("SEED_DEMO_PASSWORD is required");

const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_CHROMIUM_PATH
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH }
    : {}),
});
const page = await browser.newPage();
const consoleErrors = [];
page.on("console", (message) => {
  if (
    message.type() === "error" &&
    !message.text().startsWith("Failed to load resource:")
  ) {
    consoleErrors.push(message.text());
  }
});
page.on("pageerror", (error) => consoleErrors.push(error.message));

async function expectVisible(locator) {
  await locator.waitFor({ state: "visible", timeout: 10_000 });
}

async function login(email) {
  await page.getByLabel("이메일").fill(email);
  await page.getByLabel("비밀번호").fill(password);
  await page.getByRole("button", { name: "로그인" }).click();
}

try {
  await page.goto(baseUrl);
  await page.waitForLoadState("networkidle");
  await expectVisible(page.getByRole("button", { name: "로그인" }));

  await login("helper@example.com");
  await expectVisible(page.getByText("Role: HELPER"));
  await expectVisible(page.getByText("Status: ACTIVE"));
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expectVisible(page.getByText("Role: HELPER"));
  await page.getByText("로그아웃").click();
  await expectVisible(page.getByRole("button", { name: "로그인" }));

  await login("requester@example.com");
  await expectVisible(page.getByText("Role: REQUESTER"));
  await page.getByText("로그아웃").click();
  await expectVisible(page.getByRole("button", { name: "로그인" }));

  await login("admin@example.com");
  await expectVisible(page.getByText("관리자 대시보드는 별도 서비스입니다."));
  await page.getByText("로그아웃").click();
  await expectVisible(page.getByRole("button", { name: "로그인" }));

  if (consoleErrors.length) {
    throw new Error(`Browser console errors: ${JSON.stringify(consoleErrors)}`);
  }

  console.log(
    "Web auth smoke passed: helper restore/logout, requester route, admin separation",
  );
} finally {
  await browser.close();
}
