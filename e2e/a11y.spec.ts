import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// Serious and critical accessibility problems fail the test, in light and dark.
for (const scheme of ["light", "dark"] as const) {
  for (const path of ["/", "/play?d=easy&new=1", "/rules", "/settings"]) {
    test(`${path} has no serious accessibility problems (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(bad.map((v) => `${v.id}: ${v.nodes.length} × ${v.nodes[0]?.target.join(" ")} ${v.nodes[0]?.failureSummary ?? ""}`)).toEqual([]);
    });
  }
}
