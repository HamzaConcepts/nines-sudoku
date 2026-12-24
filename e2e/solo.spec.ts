import { expect, Page, test } from "@playwright/test";

/** Read the running solo game's solution and the blanks from local storage. */
async function game(page: Page) {
  return page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("nines-solo")!);
    return { solution: [...s.solution].map(Number) as number[], givens: s.board.givens as number[] };
  });
}

async function startSnack(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /^Snack Size,/ }).click();
  await expect(page.getByText("Only 18 blanks")).toBeVisible();
  await page.getByRole("button", { name: "Play Snack Size" }).click();
  await expect(page.getByRole("grid", { name: "Sudoku board" })).toBeVisible();
}

test("home lists the five levels with their names", async ({ page }) => {
  await page.goto("/");
  for (const name of ["Snack Size", "Sunday Stroll", "Brain Jog", "Sweaty Palms", "Galaxy Brain"]) {
    await expect(page.getByRole("button", { name: new RegExp(`^${name},`) })).toBeVisible();
  }
});

test("a Snack Size game has 18 blanks and can be solved", async ({ page }) => {
  await startSnack(page);
  const { solution, givens } = await game(page);
  const blanks = givens.map((g, i) => (g ? -1 : i)).filter((i) => i >= 0);
  expect(blanks).toHaveLength(18);
  for (const c of blanks) {
    await page.getByRole("gridcell").nth(c).click();
    await page.getByRole("button", { name: new RegExp(`^${solution[c]}, \\d+ left$`) }).click();
  }
  await expect(page.getByText(/· Solved$/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Share result" })).toBeVisible();
});

test("a wrong digit is a strike; notes are not", async ({ page }) => {
  await startSnack(page);
  const { solution, givens } = await game(page);
  const c = givens.findIndex((g) => !g);
  // A digit that is still on the pad (some other blank needs it), so its key is enabled.
  const wrong = solution.find((d: number, i: number) => !givens[i] && i !== c && d !== solution[c])!;
  await page.getByRole("gridcell").nth(c).click();
  await page.getByRole("button", { name: /^Notes/ }).click();
  await page.getByRole("button", { name: new RegExp(`^${wrong}, `) }).click();
  await expect(page.getByLabel("Mistakes 0 of 3")).toBeVisible();
  await page.getByRole("button", { name: /^Notes/ }).click();
  await page.getByRole("button", { name: new RegExp(`^${wrong}, `) }).click();
  await expect(page.getByLabel("Mistakes 1 of 3")).toBeVisible();
});

test("ending a game shows the solution and restart clears the board", async ({ page }) => {
  await startSnack(page);
  const { solution, givens } = await game(page);
  const c = givens.findIndex((g) => !g);
  await page.getByRole("gridcell").nth(c).click();
  await page.getByRole("button", { name: new RegExp(`^${solution[c]}, `) }).click();
  await page.getByRole("button", { name: "Game menu" }).click();
  await page.getByRole("button", { name: "Restart puzzle" }).click();
  await page.getByRole("button", { name: "Restart", exact: true }).click();
  await expect(page.getByRole("gridcell").nth(c)).not.toContainText(String(solution[c]));
  await page.getByRole("button", { name: "Game menu" }).click();
  await page.getByRole("button", { name: "End game and show solution" }).click();
  await page.getByRole("button", { name: "End game", exact: true }).click();
  await expect(page.getByText(/Game ended\. The 18 highlighted cells/)).toBeVisible();
});

test("rules explain strikes and winning", async ({ page }) => {
  await page.goto("/rules");
  await expect(page.getByRole("heading", { name: "What counts as a strike" })).toBeVisible();
  await expect(page.getByText("Notes (the small pencil marks)")).toBeVisible();
  await expect(page.getByText(/Resigning always counts as a loss/)).toBeVisible();
});

test("pressing a digit highlights it on the board and in notes", async ({ page }) => {
  await startSnack(page);
  const { givens, solution } = await game(page);
  const blanks = givens.map((g, i) => (g ? -1 : i)).filter((i) => i >= 0);
  const [a, b] = blanks;
  // A digit still left to place (a fully given digit has its key disabled).
  const d = solution[blanks[2]];
  await page.getByRole("gridcell").nth(a).click();
  await page.getByRole("button", { name: /^Notes/ }).click();
  await page.getByRole("button", { name: new RegExp(`^${d}, `) }).click();
  // The pressed key is marked, the note chip is lit, and every given d is tinted.
  await expect(page.getByRole("button", { name: new RegExp(`^${d}, `) })).toHaveClass(/keyActive/);
  await expect(page.getByRole("gridcell").nth(a).locator("[class*=noteOn]")).toHaveText(String(d));
  const same = givens.map((g, i) => (g === d ? i : -1)).filter((i) => i >= 0);
  for (const c of same) await expect(page.getByRole("gridcell").nth(c)).toHaveClass(/same/);
  // Moving to another empty cell keeps the digit lit.
  await page.getByRole("gridcell").nth(b).click();
  await expect(page.getByRole("gridcell").nth(a).locator("[class*=noteOn]")).toHaveText(String(d));
});

/** Lose on three strikes, then choose to keep going without a limit. */
async function keepGoing(page: Page) {
  await startSnack(page);
  const { solution, givens } = await game(page);
  const blanks = givens.map((g, i) => (g ? -1 : i)).filter((i) => i >= 0);
  const wrongFor = (c: number) => solution.find((d, i) => !givens[i] && i !== c && d !== solution[c])!;
  const placeWrong = async (c: number) => {
    await page.getByRole("gridcell").nth(c).click();
    await page.getByRole("button", { name: new RegExp(`^${wrongFor(c)}, `) }).click();
  };
  for (const c of blanks.slice(0, 3)) await placeWrong(c);
  await page.getByRole("button", { name: "Keep going (unranked)" }).click();
  await expect(page.getByText("Unranked", { exact: true })).toBeVisible();
  return { solution, blanks, placeWrong };
}

const checks = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem("nines-solo")!).board.check as string[]);

test("after Keep going, wrong digits are still marked and there is no second game over", async ({ page }) => {
  const { solution, blanks, placeWrong } = await keepGoing(page);
  for (const c of blanks.slice(3, 7)) {
    await placeWrong(c);
    await expect.poll(async () => (await checks(page))[c]).toBe("wrong");
  }
  await expect(page.getByText("Game over")).toHaveCount(0);
  for (const c of blanks) {
    await page.getByRole("gridcell").nth(c).click();
    await page.getByRole("button", { name: new RegExp(`^${solution[c]}, `) }).click();
  }
  await expect(page.getByText(/· Solved$/)).toBeVisible();
});

test("an unranked game saved with unchecked digits marks them on resume", async ({ page }) => {
  const { solution, blanks, placeWrong } = await keepGoing(page);
  const [wrong, right] = blanks.slice(3);
  await placeWrong(wrong);
  await page.getByRole("gridcell").nth(right).click();
  await page.getByRole("button", { name: new RegExp(`^${solution[right]}, `) }).click();
  // Games saved before this change left these digits unchecked.
  await page.goto("/rules");
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("nines-solo")!);
    s.board.check = s.board.check.map(() => "none");
    localStorage.setItem("nines-solo", JSON.stringify(s));
  });
  await page.goto("/play?resume=1");
  await expect.poll(async () => (await checks(page))[wrong]).toBe("wrong");
  expect((await checks(page))[right]).toBe("correct");
});

test("Check at end still checks nothing until the board is full, unranked or not", async ({ page }) => {
  const { blanks, placeWrong } = await keepGoing(page);
  await page.goto("/rules");
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("nines-settings") ?? '{"state":{},"version":2}');
    s.state.soloMistakes = 0;
    localStorage.setItem("nines-settings", JSON.stringify(s));
  });
  await page.goto("/play?resume=1");
  await placeWrong(blanks[3]);
  await expect.poll(async () => JSON.parse(await page.evaluate(() => localStorage.getItem("nines-solo")!)).board.values[blanks[3]]).not.toBe(0);
  expect((await checks(page))[blanks[3]]).toBe("none");
});
