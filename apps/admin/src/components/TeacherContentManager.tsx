import { useState, type ChangeEvent } from "react";
import { Plus, Send, Trash2, Upload } from "lucide-react";
import { businessHeaders, businessMode, useDemo } from "@crazytalk/shared/react";
import type {
  Announcement,
  TeacherMessage,
  TrainingCourse,
  TrainingMaterial,
  TrainingQuestion,
} from "@crazytalk/shared";
import {
  Badge,
  Button,
  EmptyState,
  Field,
  Modal,
  Panel,
  Select,
  useToast,
} from "@crazytalk/ui";
import { useBusinessAction } from "../pages/operations/common";

export function TeacherCommunicationsPanel() {
  const { data, accountId } = useDemo();
  const run = useBusinessAction();
  const toast = useToast();

  const currentAccountName =
    data.accounts.find((a) => a.id === accountId)?.name || "教务管理员";
  const announcements = data.announcements ?? [];
  const activeTeachers = data.teachers.filter((t) => t.status === "在职");

  const [annModal, setAnnModal] = useState<{
    id?: string;
    title: string;
    body: string;
    active: boolean;
  } | null>(null);

  const [targetTeacherId, setTargetTeacherId] = useState("__all__");
  const [category, setCategory] = useState<TeacherMessage["category"]>("academic");
  const [msgTitle, setMsgTitle] = useState("");
  const [msgBody, setMsgBody] = useState("");
  const [targetPath, setTargetPath] = useState("/");
  const [sendingMsg, setSendingMsg] = useState(false);

  async function saveAnnouncement() {
    if (!annModal || !annModal.title.trim()) return;
    await run(
      {
        type: "announcement.save",
        announcement: {
          ...(annModal.id ? { id: annModal.id } : {}),
          title: annModal.title.trim(),
          body: annModal.body.trim(),
          active: annModal.active,
          pinned: true,
          createdBy: currentAccountName,
        },
      },
      () => {
        setAnnModal(null);
        toast("公告已保存");
      },
    );
  }

  async function toggleAnnouncement(item: Announcement) {
    await run(
      {
        type: "announcement.save",
        announcement: { ...item, active: !item.active },
      },
      () => toast(item.active ? "公告已停用" : "公告已启用"),
    );
  }

  async function deleteAnnouncement(id: string) {
    await run({ type: "announcement.delete", id }, () => toast("公告已删除"));
  }

  async function sendMessage() {
    if (!msgTitle.trim() || !msgBody.trim() || sendingMsg) return;
    const teacherIds =
      targetTeacherId === "__all__"
        ? activeTeachers.map((t) => t.id)
        : [targetTeacherId];
    if (!teacherIds.length) {
      toast("暂无可发送的在职老师");
      return;
    }
    setSendingMsg(true);
    try {
      await run(
        {
          type: "teacherMessage.send",
          teacherIds,
          category,
          title: msgTitle.trim(),
          body: msgBody.trim(),
          targetPath: targetPath === "__none__" ? undefined : targetPath,
        },
        () => {
          setMsgTitle("");
          setMsgBody("");
          toast(`已向 ${teacherIds.length} 位老师发送站内消息`);
        },
      );
    } finally {
      setSendingMsg(false);
    }
  }

  return (
    <div className="stack">
      <Panel
        title="系统公告管理"
        description="启用中的系统公告将展示在老师端「今日」首页的快捷通知卡片中。"
        action={
          <Button
            variant="primary"
            size="sm"
            onClick={() =>
              setAnnModal({ title: "", body: "", active: true })
            }
          >
            <Plus size={15} />
            发布公告
          </Button>
        }
      >
        {announcements.length ? (
          <div className="stack">
            {announcements.map((item) => (
              <div key={item.id} className="inset row between wrap">
                <div className="stack-sm" style={{ flex: 1, minWidth: 240 }}>
                  <div className="row" style={{ gap: 8 }}>
                    <strong>{item.title}</strong>
                    <Badge tone={item.active ? "success" : "neutral"}>
                      {item.active ? "展示中" : "已停用"}
                    </Badge>
                  </div>
                  <p className="muted">{item.body}</p>
                  <small className="muted">
                    {item.createdBy} · {item.publishedAt.slice(0, 10)}
                  </small>
                </div>
                <div className="row">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      setAnnModal({
                        id: item.id,
                        title: item.title,
                        body: item.body,
                        active: item.active,
                      })
                    }
                  >
                    编辑
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => toggleAnnouncement(item)}
                  >
                    {item.active ? "停用" : "启用"}
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    aria-label={`删除公告 ${item.title}`}
                    onClick={() => deleteAnnouncement(item.id)}
                  >
                    <Trash2 size={14} />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            title="暂无系统公告"
            description="点击右上角「发布公告」向老师端首页同步重要提醒。"
          />
        )}
      </Panel>

      <Panel
        title="向老师发送站内消息"
        description="消息将实时送达老师端「消息」收件箱，支持点击直达对应业务页面。"
      >
        <div className="stack">
          <div className="form-grid">
            <Field label="接收老师">
              <Select
                aria-label="接收老师"
                value={targetTeacherId}
                onValueChange={setTargetTeacherId}
              >
                <option value="__all__">
                  全部在职老师（{activeTeachers.length} 位）
                </option>
                {activeTeachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}（{t.so}）
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="消息分类">
              <Select
                aria-label="消息分类"
                value={category}
                onValueChange={(v) =>
                  setCategory(v as TeacherMessage["category"])
                }
              >
                <option value="academic">教务通知</option>
                <option value="system">系统通知</option>
                <option value="payroll">薪资提醒</option>
                <option value="feedback">教学反馈</option>
                <option value="training">培训通知</option>
              </Select>
            </Field>
          </div>
          <div className="form-grid">
            <Field label="消息标题" required>
              <input
                value={msgTitle}
                onChange={(e) => setMsgTitle(e.target.value)}
                placeholder="例如：请核对本周排课变更"
              />
            </Field>
            <Field label="点击跳转页面">
              <Select
                aria-label="点击跳转页面"
                value={targetPath}
                onValueChange={setTargetPath}
              >
                <option value="/">今日首页</option>
                <option value="/schedule">课表</option>
                <option value="/me/attendance">我的考勤</option>
                <option value="/me/pay">我的薪资</option>
                <option value="/me/training">Training Kit</option>
                <option value="/me/feedback">教学反馈</option>
                <option value="__none__">仅展示不跳转</option>
              </Select>
            </Field>
          </div>
          <Field label="消息正文" required>
            <textarea
              value={msgBody}
              onChange={(e) => setMsgBody(e.target.value)}
              placeholder="输入发送给老师的通知内容"
            />
          </Field>
          <div>
            <Button
              variant="primary"
              disabled={!msgTitle.trim() || !msgBody.trim() || sendingMsg}
              onClick={sendMessage}
            >
              <Send size={15} />
              发送站内消息
            </Button>
          </div>
        </div>
      </Panel>

      <Modal
        open={Boolean(annModal)}
        onClose={() => setAnnModal(null)}
        title={annModal?.id ? "编辑公告" : "发布公告"}
        footer={
          <>
            <Button onClick={() => setAnnModal(null)}>取消</Button>
            <Button
              variant="primary"
              disabled={!annModal?.title.trim()}
              onClick={saveAnnouncement}
            >
              保存公告
            </Button>
          </>
        }
      >
        {annModal ? (
          <div className="stack">
            <Field label="公告标题" required>
              <input
                value={annModal.title}
                onChange={(e) =>
                  setAnnModal({ ...annModal, title: e.target.value })
                }
              />
            </Field>
            <Field label="公告正文">
              <textarea
                value={annModal.body}
                onChange={(e) =>
                  setAnnModal({ ...annModal, body: e.target.value })
                }
              />
            </Field>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

export function TrainingKitManagerPanel() {
  const { data } = useDemo();
  const run = useBusinessAction();
  const toast = useToast();

  const courses = data.trainingCourses ?? [];
  const attempts = data.trainingAttempts ?? [];
  const activeTeachers = data.teachers.filter((t) => t.status === "在职");

  const [editing, setEditing] = useState<{
    id?: string;
    title: string;
    summary: string;
    required: boolean;
    passScore: number;
    active: boolean;
    materials: TrainingMaterial[];
    questions: TrainingQuestion[];
  } | null>(null);
  const [uploadingFile, setUploadingFile] = useState(false);

  function openNewCourse() {
    setEditing({
      title: "",
      summary: "",
      required: true,
      passScore: 80,
      active: true,
      materials: [],
      questions: [
        {
          id: `q-${Date.now()}`,
          prompt: "",
          options: ["选项 A", "选项 B"],
          answerIndices: [0],
          multi: false,
        },
      ],
    });
  }

  function openEditCourse(course: TrainingCourse) {
    setEditing({
      id: course.id,
      title: course.title,
      summary: course.summary,
      required: course.required,
      passScore: course.passScore,
      active: course.active,
      materials: structuredClone(course.materials),
      questions: structuredClone(course.questions),
    });
  }

  async function handleUploadMaterial(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !editing) return;
    const isPdf = file.type === "application/pdf";
    const isVideo = file.type.startsWith("video/");
    const kind: TrainingMaterial["kind"] = isPdf
      ? "pdf"
      : isVideo
        ? "video"
        : "doc";
    if (businessMode()) {
      setUploadingFile(true);
      try {
        const res = await fetch("/api/files/raw", {
          method: "POST",
          credentials: "same-origin",
          headers: {
            ...businessHeaders(),
            "Content-Type": file.type || "application/pdf",
          },
          body: file,
        });
        if (!res.ok) throw new Error("附件上传失败");
        const { url } = (await res.json()) as { url: string };
        setEditing((curr) =>
          curr
            ? {
                ...curr,
                materials: [
                  ...curr.materials,
                  {
                    id: `mat-${Date.now()}`,
                    kind,
                    title: file.name,
                    url,
                    sizeText: `${Math.max(1, Math.round(file.size / 1024))} KB`,
                  },
                ],
              }
            : curr,
        );
      } catch (cause) {
        toast(cause instanceof Error ? cause.message : "上传失败");
      } finally {
        setUploadingFile(false);
      }
      return;
    }

    setEditing((curr) =>
      curr
        ? {
            ...curr,
            materials: [
              ...curr.materials,
              {
                id: `mat-${Date.now()}`,
                kind,
                title: file.name,
                url: `#demo-${file.name}`,
                sizeText: `${Math.max(1, Math.round(file.size / 1024))} KB`,
              },
            ],
          }
        : curr,
    );
  }

  async function saveCourse() {
    if (!editing || !editing.title.trim()) return;
    await run(
      {
        type: "trainingCourse.save",
        course: {
          ...(editing.id ? { id: editing.id } : {}),
          title: editing.title.trim(),
          summary: editing.summary.trim(),
          required: editing.required,
          passScore: Number(editing.passScore) || 80,
          active: editing.active,
          materials: editing.materials,
          questions: editing.questions.filter((q) => q.prompt.trim()),
        },
      },
      () => {
        setEditing(null);
        toast("培训课程已保存");
      },
    );
  }

  return (
    <div className="stack">
      <Panel
        title="Training Kit 课程与测验管理"
        description="支持上传 PDF/视频教材并配置在线考核题目，老师通过必修测验后系统自动同步培训完成状态。"
        action={
          <Button variant="primary" size="sm" onClick={openNewCourse}>
            <Plus size={15} />
            新增培训课程
          </Button>
        }
      >
        {courses.length ? (
          <div className="stack">
            {courses.map((course) => {
              const passedTeachers = new Set(
                attempts
                  .filter((a) => a.courseId === course.id && a.passed)
                  .map((a) => a.teacherId),
              );
              return (
                <div key={course.id} className="inset row between wrap">
                  <div className="stack-sm" style={{ flex: 1, minWidth: 260 }}>
                    <div className="row" style={{ gap: 8 }}>
                      <strong>{course.title}</strong>
                      <Badge tone={course.required ? "warning" : "neutral"}>
                        {course.required ? "必修" : "选修"}
                      </Badge>
                      <Badge tone={course.active ? "success" : "neutral"}>
                        {course.active ? "已上线" : "已下线"}
                      </Badge>
                    </div>
                    <p className="muted">{course.summary}</p>
                    <small className="muted">
                      资料 {course.materials.length} 份 · 测验{" "}
                      {course.questions.length} 题（及格 {course.passScore} 分）·
                      已通过 {passedTeachers.size}/{activeTeachers.length} 位在职老师
                    </small>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => openEditCourse(course)}
                  >
                    编辑课程与题库
                  </Button>
                </div>
              );
            })}
          </div>
        ) : (
          <EmptyState
            title="暂无培训课程"
            description="点击「新增培训课程」创建老师在线学习资料与考核试卷。"
          />
        )}
      </Panel>

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={editing?.id ? "编辑培训课程" : "新增培训课程"}
        width={640}
        footer={
          <>
            <Button onClick={() => setEditing(null)}>取消</Button>
            <Button
              variant="primary"
              disabled={!editing?.title.trim() || uploadingFile}
              onClick={saveCourse}
            >
              保存培训课程
            </Button>
          </>
        }
      >
        {editing ? (
          <div className="stack">
            <Field label="课程名称" required>
              <input
                value={editing.title}
                onChange={(e) =>
                  setEditing({ ...editing, title: e.target.value })
                }
              />
            </Field>
            <Field label="课程简介">
              <textarea
                value={editing.summary}
                onChange={(e) =>
                  setEditing({ ...editing, summary: e.target.value })
                }
              />
            </Field>
            <div className="form-grid">
              <Field label="课程类型">
                <Select
                  aria-label="课程类型"
                  value={editing.required ? "required" : "optional"}
                  onValueChange={(v) =>
                    setEditing({ ...editing, required: v === "required" })
                  }
                >
                  <option value="required">必修</option>
                  <option value="optional">选修</option>
                </Select>
              </Field>
              <Field label="及格分数（0–100）">
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={editing.passScore}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      passScore: Number(e.target.value),
                    })
                  }
                />
              </Field>
            </div>

            <div className="inset stack-sm">
              <div className="row between">
                <strong>学习资料（{editing.materials.length}）</strong>
                <label className="button ghost" style={{ cursor: "pointer" }}>
                  <Upload size={14} />
                  <span>{uploadingFile ? "上传中…" : "上传 PDF / 视频"}</span>
                  <input
                    type="file"
                    accept="application/pdf,video/mp4,video/webm,image/*"
                    style={{ display: "none" }}
                    onChange={handleUploadMaterial}
                  />
                </label>
              </div>
              {editing.materials.map((mat) => (
                <div key={mat.id} className="row between">
                  <span>
                    {mat.title} ({mat.kind.toUpperCase()})
                  </span>
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() =>
                      setEditing({
                        ...editing,
                        materials: editing.materials.filter(
                          (m) => m.id !== mat.id,
                        ),
                      })
                    }
                  >
                    移除
                  </Button>
                </div>
              ))}
            </div>

            <div className="inset stack-sm">
              <div className="row between">
                <strong>测验题目（{editing.questions.length}）</strong>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() =>
                    setEditing({
                      ...editing,
                      questions: [
                        ...editing.questions,
                        {
                          id: `q-${Date.now()}`,
                          prompt: "",
                          options: ["选项 A", "选项 B"],
                          answerIndices: [0],
                          multi: false,
                        },
                      ],
                    })
                  }
                >
                  <Plus size={14} />
                  添加题目
                </Button>
              </div>
              {editing.questions.map((q, qIndex) => (
                <div key={q.id} className="stack-sm">
                  <Field label={`第 ${qIndex + 1} 题题干`}>
                    <input
                      value={q.prompt}
                      onChange={(e) => {
                        const next = [...editing.questions];
                        next[qIndex] = { ...q, prompt: e.target.value };
                        setEditing({ ...editing, questions: next });
                      }}
                    />
                  </Field>
                  <div className="form-grid">
                    <Field label="选项（用 | 分隔）">
                      <input
                        value={q.options.join(" | ")}
                        onChange={(e) => {
                          const opts = e.target.value
                            .split("|")
                            .map((s) => s.trim())
                            .filter(Boolean);
                          const next = [...editing.questions];
                          next[qIndex] = {
                            ...q,
                            options: opts.length >= 2 ? opts : ["选项 A", "选项 B"],
                          };
                          setEditing({ ...editing, questions: next });
                        }}
                      />
                    </Field>
                    <Field label="正确答案（0 起序号）">
                      <input
                        type="number"
                        min={0}
                        max={Math.max(0, q.options.length - 1)}
                        value={q.answerIndices[0] ?? 0}
                        onChange={(e) => {
                          const next = [...editing.questions];
                          next[qIndex] = {
                            ...q,
                            answerIndices: [Number(e.target.value) || 0],
                          };
                          setEditing({ ...editing, questions: next });
                        }}
                      />
                    </Field>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
