import { useMemo, useState } from "react";
import { Plus, Send, Trash2, X } from "lucide-react";
import { useDemo } from "@crazytalk/shared/react";
import type {
  Announcement,
  TeacherMessage,
  TrainingCourse,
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
import {
  TrainingCourseModal,
  type TrainingCourseDraft,
} from "./TrainingCourseModal";
import "./teacher-content-manager.css";

const ALL_ACTIVE_TEACHERS = "__all__";

function normalizeTeacherRecipients(
  prev: string[],
  next: string[],
): string[] {
  const hadAll = prev.includes(ALL_ACTIVE_TEACHERS);
  const hasAll = next.includes(ALL_ACTIVE_TEACHERS);
  if (!hadAll && hasAll) return [ALL_ACTIVE_TEACHERS];
  if (hadAll && hasAll && next.length > 1) {
    return next.filter((id) => id !== ALL_ACTIVE_TEACHERS);
  }
  return next.filter((id) => id !== ALL_ACTIVE_TEACHERS);
}

export function TeacherCommunicationsPanel() {
  const { data, accountId } = useDemo();
  const run = useBusinessAction();
  const toast = useToast();

  const currentAccountName =
    data.accounts.find((a) => a.id === accountId)?.name || "教务管理员";
  const announcements = data.announcements ?? [];
  const activeTeachers = useMemo(
    () => data.teachers.filter((t) => t.status === "在职"),
    [data.teachers],
  );

  const [annModal, setAnnModal] = useState<{
    id?: string;
    title: string;
    body: string;
    active: boolean;
  } | null>(null);

  const [selectedRecipients, setSelectedRecipients] = useState<string[]>([
    ALL_ACTIVE_TEACHERS,
  ]);
  const [category, setCategory] = useState<TeacherMessage["category"]>("academic");
  const [msgTitle, setMsgTitle] = useState("");
  const [msgBody, setMsgBody] = useState("");
  const [targetPath, setTargetPath] = useState("/");
  const [sendingMsg, setSendingMsg] = useState(false);

  const isAllTeachersSelected = selectedRecipients.includes(ALL_ACTIVE_TEACHERS);
  const activeTeacherIdSet = useMemo(
    () => new Set(activeTeachers.map((t) => t.id)),
    [activeTeachers],
  );
  const effectiveSelectValue = useMemo(
    () =>
      isAllTeachersSelected
        ? [ALL_ACTIVE_TEACHERS]
        : selectedRecipients.filter((id) => activeTeacherIdSet.has(id)),
    [isAllTeachersSelected, selectedRecipients, activeTeacherIdSet],
  );
  const selectedTeachers = useMemo(
    () =>
      isAllTeachersSelected
        ? activeTeachers
        : activeTeachers.filter((t) => effectiveSelectValue.includes(t.id)),
    [isAllTeachersSelected, activeTeachers, effectiveSelectValue],
  );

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
    const teacherIds = selectedTeachers.map((t) => t.id);
    if (!teacherIds.length) {
      toast(
        activeTeachers.length ? "请至少选择一位接收老师" : "暂无可发送的在职老师",
      );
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
                multiple
                checkboxOptions
                searchable
                size="form"
                aria-label="接收老师"
                placeholder="请选择接收老师（可多选）"
                searchPlaceholder="按老师名称搜索"
                value={effectiveSelectValue}
                onValueChange={(next) =>
                  setSelectedRecipients((prev) =>
                    normalizeTeacherRecipients(prev, next),
                  )
                }
              >
                <option value={ALL_ACTIVE_TEACHERS}>
                  全部在职老师（{activeTeachers.length} 位）
                </option>
                {activeTeachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.so ? `${t.name}（${t.so}）` : t.name}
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
          {!isAllTeachersSelected && selectedTeachers.length > 0 && (
            <div className="tcm-selected-bar" aria-label="已选接收老师">
              <div className="tcm-selected-head">
                <span>已选 {selectedTeachers.length} 位老师</span>
                <div className="tcm-selected-actions">
                  <button
                    type="button"
                    className="tcm-text-btn"
                    onClick={() =>
                      setSelectedRecipients([ALL_ACTIVE_TEACHERS])
                    }
                  >
                    切换为全部在职
                  </button>
                  <button
                    type="button"
                    className="tcm-text-btn is-muted"
                    onClick={() => setSelectedRecipients([])}
                  >
                    清空
                  </button>
                </div>
              </div>
              <div className="tcm-selected-chips">
                {selectedTeachers.map((t) => (
                  <span key={t.id} className="tcm-chip">
                    <span>{t.so ? `${t.name}（${t.so}）` : t.name}</span>
                    <button
                      type="button"
                      className="tcm-chip-remove"
                      aria-label={`移除 ${t.name}`}
                      onClick={() =>
                        setSelectedRecipients((prev) =>
                          prev.filter((id) => id !== t.id),
                        )
                      }
                    >
                      <X size={12} aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}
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
              disabled={
                !msgTitle.trim() ||
                !msgBody.trim() ||
                selectedTeachers.length === 0 ||
                sendingMsg
              }
              onClick={sendMessage}
            >
              <Send size={15} />
              {selectedTeachers.length > 0
                ? isAllTeachersSelected
                  ? `发送站内消息（全部 ${selectedTeachers.length} 位）`
                  : `发送站内消息（已选 ${selectedTeachers.length} 位）`
                : "发送站内消息"}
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

  const courses = data.trainingCourses ?? [];
  const attempts = data.trainingAttempts ?? [];
  const activeTeachers = data.teachers.filter((t) => t.status === "在职");

  const [editing, setEditing] = useState<TrainingCourseDraft | null>(null);

  function openNewCourse() {
    setEditing({
      title: "",
      summary: "",
      required: true,
      passScore: 80,
      active: true,
      materials: [],
      questions: [],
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

  return (
    <div className="stack">
      <Panel
        title="Training Kit 课程与测验管理"
        description="支持上传 PDF（≤ 30 MB）或 MP4 / WebM 视频（≤ 500 MB）教材，并分步配置单选与多选在线考核题目，老师通过必修测验后系统自动同步培训完成状态。"
        action={
          <Button variant="primary" size="sm" onClick={openNewCourse}>
            <Plus size={15} />
            新增培训课程
          </Button>
        }
      >
        {courses.length ? (
          <div className="tkm-course-grid">
            {courses.map((course) => {
              const passedTeachers = new Set(
                attempts
                  .filter((a) => a.courseId === course.id && a.passed)
                  .map((a) => a.teacherId),
              );
              const passPct = activeTeachers.length
                ? Math.min(
                    100,
                    Math.round(
                      (passedTeachers.size / activeTeachers.length) * 100,
                    ),
                  )
                : 0;
              return (
                <article key={course.id} className="tkm-course-card">
                  <div className="tkm-course-badges">
                    <Badge tone={course.required ? "warning" : "neutral"}>
                      {course.required ? "必修" : "选修"}
                    </Badge>
                    <Badge tone={course.active ? "success" : "neutral"}>
                      {course.active ? "已上线" : "已下线"}
                    </Badge>
                  </div>

                  <div className="tkm-course-body">
                    <h4 className="tkm-course-title">{course.title}</h4>
                    <p className="tkm-course-summary">
                      {course.summary || "暂无课程简介"}
                    </p>
                  </div>

                  <div className="tkm-course-metrics">
                    <div className="tkm-course-metric">
                      <span>学习资料</span>
                      <strong>{course.materials.length} 份</strong>
                    </div>
                    <div className="tkm-course-metric">
                      <span>测验题目</span>
                      <strong>{course.questions.length} 题</strong>
                    </div>
                    <div className="tkm-course-metric">
                      <span>及格分数</span>
                      <strong>{course.passScore} 分</strong>
                    </div>
                  </div>

                  <div className="tkm-course-progress">
                    <div className="tkm-course-progress-head">
                      <span>在职老师通过</span>
                      <strong>
                        {passedTeachers.size} / {activeTeachers.length} 人
                      </strong>
                    </div>
                    <div className="tkm-course-progress-track">
                      <div
                        className={`tkm-course-progress-fill ${passPct === 100 && activeTeachers.length > 0 ? "is-complete" : ""}`}
                        style={{ width: `${passPct}%` }}
                      />
                    </div>
                  </div>

                  <div className="tkm-course-footer">
                    <span className="tkm-course-updated">
                      {course.updatedAt
                        ? `更新于 ${course.updatedAt.slice(0, 10)}`
                        : ""}
                    </span>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => openEditCourse(course)}
                    >
                      编辑课程与题库
                    </Button>
                  </div>
                </article>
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

      <TrainingCourseModal
        draft={editing}
        onClose={() => setEditing(null)}
        onSaved={() => setEditing(null)}
      />
    </div>
  );
}
