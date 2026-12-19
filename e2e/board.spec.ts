import { expect, test } from "@playwright/test";

// Hard puzzles can have a whole row or column with no givens. Every cell must still be the same size.
test("empty rows and columns keep their size", async ({ page }) => {
  await page.goto("/play?d=expert&new=1");
  await page.getByRole("grid", { name: "Sudoku board" }).waitFor();
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("nines-solo")!);
    // Blank row 0, column 4 and the middle box.
    s.board.givens = s.board.givens.map((g: number, c: number) =>
      Math.floor(c / 9) === 0 || c % 9 === 4 || (Math.floor(c / 27) === 1 && Math.floor((c % 9) / 3) === 1) ? 0 : g);
    s.board.values = s.board.givens.slice();
    localStorage.setItem("nines-solo", JSON.stringify(s));
  });
  await page.goto("/play?resume=1");
  const cells = page.getByRole("gridcell");
  await expect(cells).toHaveCount(81);
  const boxes = await cells.evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => [r.width, r.height]));
  const sizes = boxes.flat();
  // Box borders are 1 px thicker than cell borders, so allow a little slack.
  expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThan(3);
});
