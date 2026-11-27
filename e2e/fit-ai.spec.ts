import { expect, test } from "@playwright/test";

async function completeQuickQuiz(page: import("@playwright/test").Page) {
  await page.goto("/quiz?mode=quick");
  await expect(page.locator(".quiz-page")).toBeVisible();

  for (let i = 0; i < 8; i++) {
    if (page.url().endsWith("/results")) {
      break;
    }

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
    await page.waitForTimeout(200);
  }

  await expect(page).toHaveURL(/\/results$/);
  await expect(page.locator(".quickfit-results")).toBeVisible();
}

test.describe("Fit AI Copilot", () => {
  test("renders and answers in English", async ({ page }) => {
    await completeQuickQuiz(page);

    await expect(page.locator(".fit-ai-panel")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Ask Fit AI" })).toBeVisible();

    await page.locator(".fit-ai-chip").first().click();

    await expect(page.locator(".fit-ai-message.assistant").last()).toBeVisible();
    await expect(page.locator(".fit-ai-message.assistant").last()).not.toHaveText(/^\s*$/);
    await expect(page.locator(".fit-ai-mode")).toBeVisible();
  });

  test("switches to Korean and returns Korean copilot response", async ({ page }) => {
    await completeQuickQuiz(page);

    await page.locator(".language-selector").selectOption("ko");
    await expect(page.getByRole("heading", { name: "Fit AI에게 물어보기" })).toBeVisible();

    const input = page.locator(".fit-ai-input");
    await input.fill("왜 이 세팅이야?");
    await page.getByRole("button", { name: "보내기" }).click();

    const assistantReply = page.locator(".fit-ai-message.assistant").last();
    await expect(assistantReply).toBeVisible();
    await expect(assistantReply).toContainText(/세팅|추천|분산|신뢰도/);
  });
});
