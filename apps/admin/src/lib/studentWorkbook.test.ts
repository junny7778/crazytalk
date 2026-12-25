import { it, expect } from "vitest";
import { Workbook } from "exceljs";
import { createSeed } from "@crazytalk/shared";
import { readStudentWorkbook } from "./studentWorkbook";
it("拒绝旧版字段布局和缺失业务列的文件", async () => {
  const book = new Workbook();
  book.addWorksheet("学员").addRow(["学员ID","学生群名","学生名字","手机号码"]);
  await expect(readStudentWorkbook(new Uint8Array(await book.xlsx.writeBuffer()).buffer, createSeed())).rejects.toThrow("下载当前模板");
});

import { emptyStudentProfile, splitRosterName, transition } from "@crazytalk/shared";
import { parseCustomerRoster, rosterHeaders, rosterValues } from "./customerRoster";

it("从原表拆分中英文名，保留原文与同一行的多个姓名", () => {
  for (const [raw, chineseName, englishName] of [
    ["Ma高展豪 CT10001 Jensen", "高展豪", "Jensen"],
    ["文千钰10782CTCandy", "文千钰", "Candy"],
    ["罗丁力", "罗丁力", ""], ["Ba周翊扬 CT", "周翊扬", ""],
    ["郑煜炜 CT10103 Wency 郑佳钰CT10277 Angel", "郑煜炜 郑佳钰", "Wency / Angel"],
  ]) expect(splitRosterName(raw)).toEqual({chineseName, englishName});
  const sheet = new Workbook().addWorksheet("学生");
  sheet.addRow([]); sheet.addRow(rosterHeaders);
  sheet.addRow(rosterHeaders.map(h => h === "学生" ? "Ma高展豪 CT10001 Jensen" : ""));
  const row = parseCustomerRoster(sheet, createSeed())!.rows[0];
  expect(row).toMatchObject({name:"高展豪", chineseName:"高展豪", englishName:"Jensen", roster:{fields:{学生:"Ma高展豪 CT10001 Jensen"}}});
});

it("花名册导入与导出统一等级为 L1/L2/L3，年龄优先读取 ageGroup 后兜底 ageText", () => {
  const sheet = new Workbook().addWorksheet("学生");
  sheet.addRow([]); sheet.addRow(rosterHeaders);
  sheet.addRow(rosterHeaders.map((h) => h === "学生" ? "张三" : h === "基础" ? "L1(入门)能自我介绍能说简单句子" : ""));
  sheet.addRow(rosterHeaders.map((h) => h === "学生" ? "李四" : h === "基础" ? "L0(零基础)" : ""));
  sheet.addRow(rosterHeaders.map((h) => h === "学生" ? "王五" : h === "基础" ? "A2" : ""));
  const parsed = parseCustomerRoster(sheet, createSeed())!;
  expect(parsed.rows.map((r) => r.level)).toEqual(["L1", "", ""]);
  expect(parsed.warnings.some((w) => w.includes("L0(零基础)"))).toBe(true);
  expect(parsed.warnings.some((w) => w.includes("A2"))).toBe(true);

  const seed = createSeed();
  const baseStudent = seed.students[0];
  expect(rosterValues({ ...baseStudent, age: null, ageGroup: "", ageText: "少儿(6-9岁)", level: "A2" }, seed)).toMatchObject({
    年龄: "少儿(6-9岁)",
    基础: "",
  });
  expect(rosterValues({ ...baseStudent, age: 7, ageGroup: "大童 (10-12岁+)", ageText: "少儿(6-9岁)", level: "L3(中级)能表达观点" }, seed)).toMatchObject({
    年龄: "大童 (10-12岁+)",
    基础: "L3",
  });
  expect(rosterValues({ ...baseStudent, age: 8, ageGroup: "", ageText: "" }, seed)).toMatchObject({
    年龄: 8,
  });
  const ageGroupSheet = new Workbook().addWorksheet("学生年龄段");
  ageGroupSheet.addRow([]);
  ageGroupSheet.addRow(rosterHeaders);
  ageGroupSheet.addRow(
    rosterHeaders.map((h) => (h === "学生" ? "赵六" : h === "年龄" ? "少儿(6-9岁)" : "")),
  );
  expect(parseCustomerRoster(ageGroupSheet, seed)!.rows[0].ageGroup).toBe("少儿(6-9岁)");
});

it("新建使用中文名，单填英文名会被拒绝", () => {
  const student = {...emptyStudentProfile(), englishName:"Jensen"};
  expect(() => transition(createSeed(), {type:"student.create", student})).toThrow("请填写学生中文名");
  const created = transition(createSeed(), {type:"student.create", student:{...student, englishName:"", chineseName:"高展豪"}}).data.students[0];
  expect(created).toMatchObject({name:"高展豪", chineseName:"高展豪", englishName:""});
});

it("D-09: 花名册导入同时兼容新表头「是否有接触过语言陪伴师」与旧表头「是否有接触过外教」", () => {
  const legacyHeaders = rosterHeaders.map((h) =>
    h === "是否有接触过语言陪伴师" ? "是否有接触过外教" : h,
  );
  const sheetLegacy = new Workbook().addWorksheet("学生旧表");
  sheetLegacy.addRow([]);
  sheetLegacy.addRow(legacyHeaders);
  sheetLegacy.addRow(
    legacyHeaders.map((h) =>
      h === "学生" ? "旧模板学员" : h === "是否有接触过外教" ? "有" : "",
    ),
  );
  const parsedLegacy = parseCustomerRoster(sheetLegacy, createSeed())!;
  expect(parsedLegacy.rows[0].foreignTeacherExperience).toBe("有");

  const sheetNew = new Workbook().addWorksheet("学生新表");
  sheetNew.addRow([]);
  sheetNew.addRow(rosterHeaders);
  sheetNew.addRow(
    rosterHeaders.map((h) =>
      h === "学生" ? "新模板学员" : h === "是否有接触过语言陪伴师" ? "没有" : "",
    ),
  );
  const parsedNew = parseCustomerRoster(sheetNew, createSeed())!;
  expect(parsedNew.rows[0].foreignTeacherExperience).toBe("没有");
});
