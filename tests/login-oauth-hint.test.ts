import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("login OAuth hint", () => {
  it("uses the quick-login wording", () => {
    const html = readFileSync("ops/ro-stack/dashboard/index.html", "utf8");
    expect(html).toContain(
      '<small class="ro-login-oauth-hint">可用 Google 或 Discord 快速登入，首次登入自動建立帳號</small>',
    );
    expect(html).not.toContain("新玩家請用 Google 或 Discord 登入");
  });
});
