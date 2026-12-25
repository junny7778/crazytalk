import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import type { DemoState } from "../../packages/shared/src/model";
test.skip(process.env.CT_ISOLATED_BROWSER !== "1", "Use node tests/e2e/run-isolated.mjs for isolated fixtures");
const origin = `http://127.0.0.1:${process.env.CT_ISOLATED_PORT || "5177"}`;
const teacherOrigin = `http://127.0.0.1:${process.env.CT_ISOLATED_TEACHER_PORT || "5178"}`;
test("隔离老师结课报告与教务同图读取", async ({ page, request }) => {
  const c = JSON.parse(readFileSync("/tmp/ct-browser-isolated.json", "utf8"));
  const adminLogin = await request.post(origin + "/api/session", {
    data: { login: c.login, password: c.password },
    headers: { Origin: origin },
  });
  expect(adminLogin.ok()).toBeTruthy();
  const rawInitial = await (await request.get(origin + "/api/state")).json();
  const initialState = (rawInitial.data ?? rawInitial) as DemoState;
  const targetLesson = initialState.lessons
    .filter(
      (l) =>
        l.teacherId === c.teacherId &&
        ["待确认", "已完成"].includes(l.status) &&
        l.attendance === "正常" &&
        !initialState.reports.some((r) => r.lessonId === l.id && r.screenshot),
    )
    .sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`))[0];
  expect(targetLesson).toBeTruthy();

  await page.goto(`${teacherOrigin}/lessons/${targetLesson.id}`);
  await page.locator('input[autocomplete="username"]').fill(c.teacherLogin);
  await page.locator('input[autocomplete="current-password"]').fill(c.password);
  await page.locator('form button[type="submit"]').click();
  await expect(page.locator('input[type="file"]')).toBeAttached();
  await page
    .locator('input[type="file"]')
    .setInputFiles({
      name: "ending.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6nZsAAAAASUVORK5CYII=",
        "base64",
      ),
    });
  await expect(page.locator(".th5-photo img")).toBeVisible();
  await page.locator("button.th5-primary").click();

  let savedReport: DemoState["reports"][number] | undefined;
  await expect
    .poll(async () => {
      const rawState = await (await request.get(origin + "/api/state")).json();
      const state = (rawState.data ?? rawState) as DemoState;
      savedReport = state.reports.find((r) => r.lessonId === targetLesson.id);
      return Boolean(savedReport?.screenshot);
    })
    .toBe(true);
  expect(savedReport?.screenshot).toBeTruthy();
  expect((await request.get(origin + savedReport!.screenshot!)).ok()).toBeTruthy();

  await page.context().clearCookies();
  await page.goto(origin + "/students/" + targetLesson.studentId + "?tab=courses");
  await page.getByLabel("账号", { exact: true }).fill(c.login);
  await page.getByLabel("密码", { exact: true }).fill(c.password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page
    .getByRole("button", {
      name: new RegExp(`查看课程 ${targetLesson.date} ${targetLesson.time}`),
    })
    .first()
    .click();
  const detail = page.getByRole("dialog", { name: "课程详情" });
  await expect(detail.getByRole("img", { name: "当节教材结束页" })).toBeVisible();
  await page.screenshot({
    path: "test-results/report-cross-role.png",
    fullPage: true,
  });
});
