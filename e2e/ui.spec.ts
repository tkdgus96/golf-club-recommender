import { expect, test } from "@playwright/test";

test.describe("Golf Club Recommender UI", () => {
  test("quick fit results show two setup cards with intent + scenario controls", async ({
    page,
  }) => {
    await page.goto("/quiz?mode=quick");
    await expect(page.locator(".quiz-page")).toBeVisible();

    for (let i = 0; i < 8; i++) {
      if (page.url().endsWith("/results")) break;

      const quizStep = page.locator(".quiz-step").first();
      await expect(quizStep).toBeVisible();

      const optionGroups = quizStep.locator(".quiz-options");
      const groupCount = await optionGroups.count();
      for (let groupIndex = 0; groupIndex < groupCount; groupIndex++) {
        const firstOption = optionGroups.nth(groupIndex).locator(".quiz-option").first();
        if (await firstOption.count()) {
          await firstOption.click();
        }
      }

      const nextButton = page.locator(".quiz-nav .btn.btn-primary");
      await expect(nextButton).toBeEnabled();
      await nextButton.click();
      await page.waitForTimeout(250);
    }

    await expect(page).toHaveURL(/\/results$/);
    await expect(page.locator(".quickfit-results")).toBeVisible();
    await expect(page.locator(".setup-plan-card")).toHaveCount(2);
    await expect(page.locator(".intent-slider")).toBeVisible();
    await expect(page.locator(".scenario-chip")).toHaveCount(4);

    await page.locator(".scenario-chip", { hasText: "Crosswind" }).click();
    await page.locator(".intent-slider").evaluate((node) => {
      const input = node as HTMLInputElement;
      input.value = "80";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });

    await expect(page.locator(".setup-plan-card").first()).toContainText(/Carry|Strokes Gained/);

    await page.locator("a.nav-link[href='/catalog']").first().click();
    await expect(page).toHaveURL(/\/catalog$/);
    await expect(page.locator(".catalog-page")).toBeVisible();
  });

  test("quiz tab navigation remains responsive when switching to another tab", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });

    await page.goto("/quiz");
    await expect(page.getByRole("heading", { level: 1, name: /Find Your Perfect Clubs/i })).toBeVisible();

    await page.getByRole("link", { name: /Catalog/i }).first().click();
    await expect(page).toHaveURL(/\/catalog$/);
    await expect(page.getByRole("heading", { level: 1, name: /Golf Club Catalog/i })).toBeVisible();

    expect(
      consoleErrors.some((line) => line.includes("Maximum update depth exceeded"))
    ).toBeFalsy();
  });

  test("home page renders and can enter the quiz flow", async ({ page }) => {
    await page.goto("/");

    await expect(
      page.getByRole("heading", {
        level: 1,
        name: /Find Your Perfect Golf Clubs|Build A Precision Bag Setup|Express Fitting In Minutes/i,
      })
    ).toBeVisible();

    await page
      .getByRole("link", { name: /Get My Recommendations|Resume Quiz/i })
      .click();
    await expect(page).toHaveURL(/\/quiz$/);
    await expect(page.getByRole("heading", { level: 1, name: /Find Your Perfect Clubs/i })).toBeVisible();
  });

  test("catalog page loads clubs and filter controls", async ({ page }) => {
    await page.goto("/catalog");

    await expect(
      page.getByRole("heading", { level: 1, name: /Golf Club Catalog/i })
    ).toBeVisible();

    await expect(page.getByRole("button", { name: /^Search$/i })).toBeVisible();
    await expect(page.getByText(/Showing \d+ clubs/i)).toBeVisible();

    const cards = page.locator(".club-card");
    await expect(cards.first()).toBeVisible();
    expect(await cards.count()).toBeGreaterThan(0);
  });

  test("shaft fitting page shows expanded vendor list", async ({ page }) => {
    await page.goto("/shafts");

    await expect(page.getByRole("heading", { level: 1, name: /Shaft Fitting/i })).toBeVisible();

    const vendorSelect = page
      .locator(".filters-sidebar .filter-group")
      .first()
      .locator("select");

    await expect(vendorSelect).toBeVisible();

    const options = await vendorSelect.locator("option").allTextContents();
    expect(options).toContain("ACCRA");
    expect(options).toContain("ALDILA");
    expect(options).toContain("Nippon");
  });

  test("shaft compare flow calculates predicted changes including dispersion", async (
    { page },
    testInfo
  ) => {
    test.skip(
      testInfo.project.use.headless !== false,
      "Compare trajectory rendering requires a real WebGL context (run with --headed)."
    );

    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto("/compare");

    await expect(
      page.getByRole("heading", { level: 1, name: /Shaft Comparison Tool/i })
    ).toBeVisible();

    const selectorPanels = page.locator(".shaft-selector");

    await selectorPanels.nth(0).locator(".dropdown-trigger").click();
    await expect(page.locator(".dropdown-menu .dropdown-item").first()).toBeVisible();
    await page.locator(".dropdown-menu .dropdown-item").first().click();

    await selectorPanels.nth(1).locator(".dropdown-trigger").click();
    await expect(page.locator(".dropdown-menu .dropdown-item").first()).toBeVisible();
    await page.locator(".dropdown-menu .dropdown-item").first().click();

    await expect(page.locator(".selected-shaft")).toHaveCount(2);

    const compareButton = page.getByRole("button", { name: /Compare Shafts/i });
    await expect(compareButton).toBeEnabled();
    await compareButton.click();
    await expect(page).toHaveURL(/\/compare$/);

    const comparisonResults = page.locator(".comparison-results");
    await expect(comparisonResults).toBeVisible();
    expect(await comparisonResults.locator(".change-item").count()).toBeGreaterThan(0);

    await expect(page.locator(".trajectory-section canvas")).toBeVisible();
    expect(pageErrors, `Page errors: ${pageErrors.join(" | ")}`).toEqual([]);
  });
});
