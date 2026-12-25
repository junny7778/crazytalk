import { normalizeStudentLevel, studentSurveyDetails, type Student } from "@crazytalk/shared";

export type StudentField = {
  key: keyof Student;
  label: string;
};

// These groups preserve the 27 business columns of 学生课程信息表.
export const studentFieldGroups: { title: string; fields: StudentField[] }[] = [
  {
    title: "学生基本信息",
    fields: [
      { key: "sourceSequence", label: "序号" },
      { key: "name", label: "学生名字" },
      { key: "englishName", label: "学生英文名" },
      { key: "phone", label: "手机号码" },
      { key: "age", label: "年龄" },
      { key: "gender", label: "性别" },
    ],
  },
  {
    title: "订单与续课",
    fields: [
      { key: "channel", label: "渠道" },
      { key: "project", label: "项目" },
      { key: "orderStatus", label: "订单状态" },
      { key: "purchaseDate", label: "买单日期" },
      { key: "totalUnits", label: "总课时" },
      { key: "renewalStatus", label: "是否续课" },
    ],
  },
  {
    title: "教学安排",
    fields: [
      { key: "teacherName", label: "上课老师" },
      { key: "material", label: "教材" },
      { key: "scheduleText", label: "上课时间" },
      { key: "frequencyText", label: "周上课频次" },
      { key: "firstLessonDate", label: "第一节课" },
    ],
  },
  {
    title: "学习特点与偏好",
    fields: [
      { key: "personality", label: "小孩性格" },
      { key: "foreignTeacherExperience", label: "语言陪伴师上课经验" },
      { key: "preferences", label: "喜欢的老师类型" },
    ],
  },
  {
    title: "课中相关",
    fields: [
      { key: "legacyComplaints", label: "投诉记录（次数）" },
      { key: "legacyCompensations", label: "赠课记录（补偿次数）" },
      { key: "legacyMissed", label: "被缺席记录（次数）" },
    ],
  },
  {
    title: "换老师记录",
    fields: [
      { key: "originalTeacher", label: "原老师" },
      { key: "firstChangedTeacher", label: "首次换老师" },
      { key: "secondChangedTeacher", label: "二次换老师" },
    ],
  },
];

export const studentProfileSurveyFields: StudentField[] = [
  { key: "ageGroup", label: "年龄段" },
  { key: "level", label: "口语基础" },
  { key: "personality", label: "小孩性格" },
  { key: "interests", label: "兴趣爱好" },
  { key: "membershipDuration", label: "加入体系时长" },
  { key: "listeningHours", label: "听力输入总时长" },
  { key: "foreignTeacherExperience", label: "语言陪伴师上课经验" },
  { key: "preferredLessonTime", label: "预选上课时段" },
  { key: "preferences", label: "喜欢的老师类型" },
  { key: "learningNotes", label: "其他备注" },
];

export const studentOverviewFieldGroups = studentFieldGroups.filter((group) =>
  ["学生基本信息", "订单与续课", "教学安排"].includes(group.title),
);

export function formatOrderStatusDisplay(status?: string): string {
  if (!status) return "";
  return status === "退款" ? "退费" : status;
}

export function studentFieldValue(
  student: Student,
  key: StudentField["key"],
): string | number | null {
  if (key === "orderStatus") {
    return formatOrderStatusDisplay(student.orderStatus) || null;
  }
  if (key === "age")
    return (
      studentSurveyDetails(student).ageGroup ||
      (student.age === null ? student.ageText || null : `${student.age} 岁`)
    );
  if (key === "level")
    return normalizeStudentLevel(student.level) || null;
  const value = student[key];
  return typeof value === "string" || typeof value === "number" ? value : null;
}
