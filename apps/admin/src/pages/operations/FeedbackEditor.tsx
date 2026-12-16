import { businessMode, businessRequest } from "@crazytalk/shared/react";
import { DatePicker } from "@crazytalk/ui";
import { useState } from "react";
import { useDemo } from "@crazytalk/shared/react";
import {
  feedbackCategoryOptions,
  DEMO_TODAY,
  type Feedback,
  type FeedbackDetailsInput,
} from "@crazytalk/shared";
import { Button, Drawer, Field, Select, Modal } from "@crazytalk/ui";
import { X } from "lucide-react";
import ScreenshotUploader from "../../components/ScreenshotUploader";
import { useBusinessAction } from "./common";
import "./feedback.css";

export const feedbackStages = [
  "≤3节课",
  "课中问题",
  "首月",
  "第二月",
  "第三月",
  "其他",
];
export const feedbackGrades = ["一星", "二星", "三星", "四星", "五星"];
export const customerProgresses = [
  "未处理",
  "处理中",
  "已处理",
  "待TM判定",
  "待回访",
  "已完成",
];
export const processingResults = [
  "处理成功",
  "处理失败",
  "待补充信息",
  "无需处理",
];
export function feedbackCategories(record: Feedback) {
  return record.categories.length
    ? record.categories
    : record.category
      ? [record.category]
      : [];
}
export function OptionalSelect({
  label,
  value,
  onChange,
  options,
  placeholder = "未填写",
}: {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  options: string[];
  placeholder?: string;
}) {
  return (
    <Select
      aria-label={label || placeholder}
      value={value}
      onValueChange={onChange}
    >
      <option value="">{placeholder}</option>
      {[
        ...new Set([
          ...options.filter((option) => !!option.trim()),
          ...(value ? [value] : []),
        ]),
      ].map((option) => (
        <option key={option} value={option}>
          {option}
        </option>
      ))}
    </Select>
  );
}
function initialRecord(
  record: Feedback | undefined,
  studentId: string,
  lessonId: string,
  data: ReturnType<typeof useDemo>["data"],
): FeedbackDetailsInput {
  const student = data.students.find(
    (item) =>
      item.id ===
      (data.studentIdAliases?.[record?.studentId || studentId] ??
        record?.studentId ??
        studentId),
  );
  const lesson = data.lessons.find(
    (item) =>
      item.id === (record?.lessonId || lessonId) &&
      item.studentId === student?.id,
  );
  const teacher = data.teachers.find(
    (item) =>
      item.id ===
      (record?.teacherId || lesson?.teacherId || student?.teacherId),
  );
  return {
    studentId: record ? record.studentId : student?.id || "",
    teacherId: record ? record.teacherId : teacher?.id || "",
    lessonId: record ? record.lessonId : lesson?.id || "",
    date: record ? record.date : DEMO_TODAY,
    owner: record ? record.owner : student?.owner || "",
    source: record ? record.source : student?.project || student?.channel || "",
    teacherName: record ? record.teacherName : teacher?.name || "",
    so: record ? record.so : teacher?.so || "",
    stage: record?.stage || "",
    grade: record?.grade || "",
    categories: record ? feedbackCategories(record) : [],
    rating: record?.rating || "差评",
    content: record?.content || "",
    screenshots: record?.screenshots || [],
  };
}
function normalizeTeacherName(value?: string) {
  return (value || "").trim().replace(/^T\.\s*/i, "").toLowerCase();
}
function studentTeacherOptions(
  data: ReturnType<typeof useDemo>["data"],
  studentId: string,
  currentTeacherId: string,
) {
  if (!studentId) return data.teachers;
  const student = data.students.find((item) => item.id === studentId);
  if (!student) return data.teachers;
  const relatedIds = new Set<string>(
    [
      student.teacherId,
      currentTeacherId,
      ...data.lessons
        .filter((lesson) => lesson.studentId === student.id)
        .map((lesson) => lesson.teacherId),
    ].filter(Boolean),
  );
  const relatedNames = new Set<string>(
    [
      student.teacherName,
      student.originalTeacher,
      student.firstChangedTeacher,
      student.secondChangedTeacher,
      ...(student.teacherChanges || []).flatMap((change) => [
        change.fromTeacher,
        change.toTeacher,
      ]),
    ]
      .map(normalizeTeacherName)
      .filter(Boolean),
  );
  const matched = data.teachers.filter(
    (teacher) =>
      relatedIds.has(teacher.id) ||
      relatedNames.has(normalizeTeacherName(teacher.name)),
  );
  if (!matched.length) return data.teachers;
  return [...matched].sort(
    (a, b) =>
      Number(b.id === student.teacherId) - Number(a.id === student.teacherId),
  );
}
export default function FeedbackEditor({
  record,
  studentId = "",
  lessonId = "",
  onClose,
  onSaved,
  lockStudent = false,
}: {
  record?: Feedback;
  studentId?: string;
  lessonId?: string;
  onClose: () => void;
  onSaved: () => void;
  lockStudent?: boolean;
}) {
  const { data } = useDemo();
  const run = useBusinessAction();
  const [initial] = useState(() =>
    initialRecord(record, studentId, lessonId, data),
  );
  const [draft, setDraft] = useState(initial);
  const [discard, setDiscard] = useState(false);
  const [classification, setClassification] = useState(["", "", ""]);
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);
  const patch = (value: Partial<FeedbackDetailsInput>) =>
    setDraft((current) => ({ ...current, ...value }));
  const paths = feedbackCategoryOptions(data.catalog);
  const options = (level: number) => [
    ...new Set(
      paths
        .filter((path) =>
          path
            .slice(0, level)
            .every((value, index) => value === classification[index]),
        )
        .map((path) => path[level])
        .filter((value): value is string => !!value),
    ),
  ];
  function requestClose() {
    if (
      uploading ||
      JSON.stringify(draft) !== JSON.stringify(initial) ||
      classification.some(Boolean)
    ) {
      setDiscard(true);
    } else onClose();
  }
  async function save() {
    setError("");
    const pendingPath = classification.filter(Boolean).join(" / ");
    const mergedCategories = pendingPath
      ? [...new Set([...draft.categories, pendingPath])]
      : draft.categories;
    const payload = pendingPath
      ? { ...draft, categories: mergedCategories }
      : draft;
    if (
      !payload.studentId ||
      !payload.teacherId ||
      !payload.date ||
      (!record && !payload.owner.trim())
    ) {
      setError("请填写反馈日期、学员、老师和教务");
      return;
    }
    if (!payload.content.trim() && !payload.categories.length) {
      setError("请填写反馈内容或至少添加一个问题分类");
      return;
    }
    if (pendingPath) {
      setDraft(payload);
      setClassification(["", "", ""]);
    }
    await run(
      record
        ? { type: "feedback.edit", id: record.id, feedback: payload }
        : { type: "feedback.create", feedback: payload },
      onSaved,
    );
  }
  const selectedStudent = data.students.find((item) => item.id === draft.studentId);
  const studentDisplay = selectedStudent
    ? `${selectedStudent.name}${selectedStudent.groupName ? ` · ${selectedStudent.groupName}` : ""}`
    : "";
  const lockOwner = lockStudent && Boolean(initial.owner.trim());
  return (
    <>
      <Drawer
        open
        onClose={requestClose}
        title={record ? "编辑反馈资料" : "登记反馈"}
        width={760}
        footer={
          <>
            <Button onClick={requestClose}>取消</Button>
            <Button variant="primary" disabled={uploading} onClick={save}>
              保存反馈
            </Button>
          </>
        }
      >
        <div className="stack feedback-editor">
          <section className="feedback-form-section">
            <h3>基本信息</h3>
            <div className="feedback-form-grid">
              <Field label="反馈日期" required>
                <DatePicker
                  placeholder="反馈日期"
                  mode="date"
                  value={draft.date}
                  onValueChange={(nextValue) => patch({ date: nextValue })}
                />
              </Field>
              <Field label="项目／渠道">
                {lockStudent ? (
                  <div
                    className={`feedback-readonly-value${draft.source ? "" : " is-empty"}`}
                  >
                    {draft.source || "未填写"}
                  </div>
                ) : (
                  <input
                    value={draft.source}
                    onChange={(event) => patch({ source: event.target.value })}
                    placeholder="例如 K12、黄子妈妈"
                  />
                )}
              </Field>
              <Field label="教务" required>
                {lockOwner ? (
                  <div className="feedback-readonly-value">{draft.owner}</div>
                ) : (
                  <OptionalSelect
                    label="教务"
                    value={draft.owner}
                    onChange={(owner) => patch({ owner })}
                    options={[
                      ...data.students.map((item) => item.owner),
                      ...(businessMode() ? data.accounts.map(a => a.name) : ["Rita", "Roma"]),
                    ]}
                    placeholder="选择教务"
                  />
                )}
              </Field>
              <Field label="学员" required>
                {lockStudent ? (
                  <div
                    className={`feedback-readonly-value${studentDisplay ? "" : " is-empty"}`}
                  >
                    {studentDisplay || "未填写"}
                  </div>
                ) : (
                  <Select
                    value={draft.studentId}
                    onValueChange={(id) => {
                      const student = data.students.find(
                        (item) => item.id === id,
                      );
                      const teacher = data.teachers.find(
                        (item) => item.id === student?.teacherId,
                      );
                      patch({
                        studentId: id,
                        owner: student?.owner || "",
                        source: student?.project || "",
                        lessonId: "",
                        teacherId: teacher?.id || "",
                        teacherName: teacher?.name || "",
                        so: teacher?.so || "",
                      });
                    }}
                    searchable
                  >
                    <option value="">选择学员</option>
                    {data.students.map((student) => (
                      <option key={student.id} value={student.id}>
                        {student.name}
                        {student.groupName ? ` · ${student.groupName}` : ""}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="老师" required>
                <Select
                  value={draft.teacherId}
                  onValueChange={(id) => {
                    const teacher = data.teachers.find(
                      (item) => item.id === id,
                    );
                    patch({
                      teacherId: id,
                      teacherName: teacher?.name || "",
                      so: teacher?.so || "",
                      lessonId: "",
                    });
                  }}
                  searchable
                >
                  <option value="">选择老师</option>
                  {studentTeacherOptions(
                    data,
                    draft.studentId,
                    draft.teacherId,
                  ).map((teacher) => (
                    <option key={teacher.id} value={teacher.id}>
                      {teacher.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="SO">
                <div
                  className={`feedback-readonly-value${draft.so ? "" : " is-empty"}`}
                >
                  {draft.so || "未填写"}
                </div>
              </Field>
              <Field label="关联课程" hint="没有具体课程时可留空。">
                <Select
                  value={draft.lessonId}
                  onValueChange={(id) => {
                    const lesson = data.lessons.find((item) => item.id === id);
                    const teacher = data.teachers.find(
                      (item) => item.id === lesson?.teacherId,
                    );
                    patch({
                      lessonId: id,
                      ...(teacher
                        ? {
                            teacherId: teacher.id,
                            teacherName: teacher.name,
                            so: teacher.so,
                          }
                        : {}),
                    });
                  }}
                >
                  <option value="">不关联具体课程</option>
                  {data.lessons
                    .filter((item) => item.studentId === draft.studentId)
                    .sort((a, b) =>
                      (b.date + b.time).localeCompare(a.date + a.time),
                    )
                    .map((lesson) => (
                      <option key={lesson.id} value={lesson.id}>
                        {lesson.date} {lesson.time} ·{" "}
                        {
                          data.teachers.find(
                            (item) => item.id === lesson.teacherId,
                          )?.name
                        }
                      </option>
                    ))}
                </Select>
              </Field>
            </div>
          </section>
          <section className="feedback-form-section">
            <h3>反馈内容</h3>
            <div className="feedback-form-grid">
              <Field label="反馈阶段">
                <OptionalSelect
                  label="反馈阶段"
                  value={draft.stage}
                  onChange={(stage) => patch({ stage })}
                  options={feedbackStages}
                />
              </Field>
              <Field label="反馈等级">
                <OptionalSelect
                  label="反馈等级"
                  value={draft.grade}
                  onChange={(grade) => patch({ grade })}
                  options={feedbackGrades}
                />
              </Field>
              <Field label="评价分类">
                <Select
                  value={draft.rating}
                  onValueChange={(value) => {
                    if (value === "好评" || value === "中评" || value === "差评")
                      patch({ rating: value });
                  }}
                >
                  <option>差评</option>
                  <option>中评</option>
                  <option>好评</option>
                </Select>
              </Field>
            </div>
            <div className="feedback-classification">
              <div className="feedback-class-grid">
                {["一级分类", "二级分类", "三级分类"].map((label, index) => (
                  <Field key={label} label={label}>
                    <OptionalSelect
                      label={label}
                      value={classification[index]}
                      onChange={(value) =>
                        setClassification((current) =>
                          current.map((part, i) =>
                            i === index ? value : i > index ? "" : part,
                          ),
                        )
                      }
                      options={options(index)}
                      placeholder="请选择"
                    />
                  </Field>
                ))}
              </div>
              <Button
                size="sm"
                variant="primary"
                disabled={!classification[0]}
                onClick={() => {
                  const path = classification.filter(Boolean).join(" / ");
                  patch({
                    categories: [...new Set([...draft.categories, path])],
                  });
                  setClassification(["", "", ""]);
                }}
              >
                确定添加
              </Button>
            </div>
            {draft.rating === "好评" && (
              <small className="muted">
                好评反馈可直接填写学员原话保存，问题分类为可选项（当前分类目录主要用于差评归因）。
              </small>
            )}
            {classification[0] && (
              <small className="muted">
                当前已选「{classification.filter(Boolean).join(" / ")}
                」，直接保存将自动纳入问题分类；如需多选请点“确定添加”。
              </small>
            )}
            <div className="feedback-category-tags">
              {draft.categories.map((path) => (
                <span key={path}>
                  {path}
                  <button
                    aria-label={`移除分类 ${path}`}
                    onClick={() =>
                      patch({
                        categories: draft.categories.filter(
                          (item) => item !== path,
                        ),
                      })
                    }
                  >
                    <X size={13} />
                  </button>
                </span>
              ))}
            </div>
            <Field label="学员反馈（原话）">
              <textarea
                rows={4}
                value={draft.content}
                onChange={(event) => patch({ content: event.target.value })}
                placeholder="记录学员或家长的原始反馈"
              />
            </Field>
            <Field label="截图">
              <ScreenshotUploader
                value={draft.screenshots}
                onChange={(screenshots) => patch({ screenshots })}
                onError={setError}
                uploading={uploading}
                onUploadingChange={setUploading}
                pasteActive={!discard}
                inputLabel="反馈截图"
              />
            </Field>
          </section>
          {error && (
            <p role="alert" className="danger">
              {error}
            </p>
          )}
        </div>
      </Drawer>
      <Modal
        open={discard}
        width={400}
        onClose={() => setDiscard(false)}
        title="放弃未保存的内容？"
        footer={
          <>
            <Button onClick={() => setDiscard(false)}>继续编辑</Button>
            <Button variant="danger" onClick={onClose}>
              放弃修改
            </Button>
          </>
        }
      >
        <p>当前反馈尚未保存，关闭后将丢失本次填写的内容。</p>
      </Modal>
    </>
  );
}
