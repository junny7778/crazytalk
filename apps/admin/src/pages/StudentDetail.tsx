import ClassInOperationFeedback from "../components/ClassInOperationFeedback";
import StudentClasses from "../components/StudentClasses";
import ProfileCard from "../components/ProfileCard";
import { studentProfileCard, type ProfileCardContent } from "../../../../packages/shared/src/profileCards";
import {rosterValues} from "../lib/customerRoster";
import { matchingSurveyOptions, studentOrganization } from "@crazytalk/shared";
import {SurveyLink} from "../components/StudentSurvey";
import StudentClassIn from "../components/StudentClassIn";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Copy, ChevronDown } from "lucide-react";
import { useDemo } from "@crazytalk/shared/react";
import { DEMO_TODAY, getStudentRiskSummary, getStudentSummary } from "@crazytalk/shared";
import StudentHistoryEditor from "../components/StudentHistoryEditor";
import {
  Badge,
  Drawer,
  Button,
  EmptyState,
  Panel,
  StatCard,
  Tabs,
  useToast,
} from "@crazytalk/ui";
import {
  StudentActionModal,
  type StudentAction,
} from "../components/StudentActions";
import StudentCourses from "../components/StudentCourses";
import { StudentLessonDrawer } from "../components/StudentLessonDrawer";
import StudentService from "../components/StudentService";
import StudentCredits from "../components/StudentCredits";
import StudentRecordDrawer from "../components/StudentRecordDrawer";
import StudentFeedbackDrawer from "../components/StudentFeedbackDrawer";
import FeedbackEditor from "./operations/FeedbackEditor";
import {
  formatOrderStatusDisplay,
  studentFieldValue,
  studentOverviewFieldGroups,
} from "../lib/studentFields";
import type {
  StudentActivity,
  StudentRecordTarget,
} from "../lib/studentActivity";
import { useStudentEvents } from "../lib/useStudentEvents";
import "./student-detail.css";
function CardNote({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <span className="student-stat-note-label">{label}：</span>
      <span className="student-stat-note-content">{children}</span>
    </>
  );
}
function Value({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="student-detail-value">
      <dt>{label}</dt>
      <dd>
        {value === "" || value === null || value === undefined ? (
          <span className="muted">未填写</span>
        ) : (
          value
        )}
      </dd>
    </div>
  );
}
function Details({ entries }: { entries: [string, ReactNode][] }) {
  return (
    <dl className="student-detail-fields">
      {entries.map(([label, value]) => (
        <Value key={label} label={label} value={value} />
      ))}
    </dl>
  );
}
const tabs = [
  { value: "profile", label: "概述信息" },
  { value: "courses", label: "课程与教材进度" },
  { value: "service", label: "服务跟进" },
  { value: "credits", label: "课时与续费" },
];
export default function StudentDetail() {
  const { id } = useParams();
  const { data, can } = useDemo();
  const navigate = useNavigate();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [card, setCard] = useState<ProfileCardContent | null>(null);
  const [action, setAction] = useState<StudentAction | null>(null);
  const [initialLessonId, setInitialLessonId] = useState<string>();
  const [initialFeedbackId, setInitialFeedbackId] = useState<string>();
  const [initialCreditKind, setInitialCreditKind] = useState<
    "新购" | "续费" | "补偿" | "赠送" | undefined
  >();
  const [lessonId, setLessonId] = useState<string | null>(null);
  const [feedbackId, setFeedbackId] = useState<string | null>(null);
  const [record, setRecord] = useState<StudentRecordTarget | null>(null);
  const [editor, setEditor] = useState<
    { kind: "new" } | { kind: "edit"; id: string } | null
  >(null);
  const [showPhone, setShowPhone] = useState(false);
  const [operationsOpen, setOperationsOpen] = useState(false);
  const [auditPageSize, setAuditPageSize] = useState(50);
  const [historyOpen, setHistoryOpen] = useState(false);
  const moreRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !moreRef.current?.contains(event.target) &&
        moreRef.current
      )
        moreRef.current.open = false;
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape" && moreRef.current?.open) {
        moreRef.current.open = false;
        moreRef.current.querySelector("summary")?.focus();
      }
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, []);
  useEffect(() => {
    if (params.get("action") === "credit") {
      setAction("credit");
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.delete("action");
          return next;
        },
        { replace: true },
      );
    }
  }, [params, setParams]);
  const student = data.students.find(
    (item) => item.id === (data.studentIdAliases?.[id || ""] ?? id),
  );
  const { events, total: totalStudentEvents } = useStudentEvents(
    student?.id ?? "",
    { pageSize: auditPageSize },
  );
  if (!student)
    return (
      <EmptyState
        title="没有找到这位学员"
      />
    );
  const rawTab = params.get("tab") || "profile";
  const tab = ["schedule", "lessons", "progress"].includes(rawTab)
    ? "courses"
    : ["feedback", "teachers"].includes(rawTab)
      ? "service"
      : rawTab === "timeline"
        ? "profile"
        : tabs.some((item) => item.value === rawTab)
          ? rawTab
          : "profile";
  const setTab = (next: string) =>
    setParams((current) => {
      const result = new URLSearchParams(current);
      result.set("tab", next);
      return result;
    });
  const packages = (data.orders ?? []).filter(order => order.studentIds.includes(student.id));
  const shared = packages.filter(order => (order.memberCount ?? order.studentIds.length) > 1);
  const nextLesson = data.lessons
    .filter(
      (item) =>
        item.studentId === student.id &&
        item.status === "未开始" &&
        item.date >= DEMO_TODAY,
    )
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))[0];
  const completedLessonCount = data.lessons.filter(
    (item) => item.studentId === student.id && item.status === "已完成",
  ).length;
  const summary = getStudentSummary(data, student.id);
  const risk = getStudentRiskSummary(data, student.id);
  const currentTeacher = summary.teacher.name || "暂未安排老师";
  const canManageService =
    can("student.reschedule") &&
    ["待排课", "在读", "停课"].includes(student.status);
  const stopped = ["停课", "结课", "退费"].includes(student.status);
  const statusRecord = events
    .filter((event) => event.type === student.status)
    .sort((a, b) =>
      (b.recordedAt || b.date).localeCompare(a.recordedAt || a.date),
    )[0];
  const fieldLabels: Record<string, string> = {
    name: "学生中文名",
    firstLessonDate: "首次上课日期",
  };
  const displayedValue = (
    key: Parameters<typeof studentFieldValue>[1],
  ): ReactNode => {
    switch (key) {
      case "name":
        return student.chineseName;
      case "age":
        return student.age != null
          ? `${student.age} 岁`
          : matchingSurveyOptions.ageGroup.some((option) => option === student.ageText) ? null : student.ageText;
      case "teacherName":
        return currentTeacher;
      case "material":
        return summary.progress.material;
      case "scheduleText":
        return summary.scheduleText || (nextLesson ? "临时安排" : "暂未排课");
      case "frequencyText":
        return summary.frequencyText || "未填写";
      case "firstLessonDate":
        return summary.firstLessonDate;
      case "purchaseDate":
        return summary.purchaseDate;
      case "totalUnits":
        return summary.totalUnits;
      case "renewalStatus":
        return summary.renewalStatus;
      default:
        return studentFieldValue(student, key);
    }
  };
  function openAction(
    next: StudentAction,
    selectedLesson?: string,
    selectedFeedback?: string,
    selectedCreditKind?: "新购" | "续费" | "补偿" | "赠送",
  ) {
    if (moreRef.current) moreRef.current.open = false;
    setInitialLessonId(selectedLesson);
    setInitialFeedbackId(selectedFeedback);
    setInitialCreditKind(selectedCreditKind);
    setAction(next);
  }
  function openFeedback(selectedId?: string) {
    setRecord(null);
    setLessonId(null);
    if (selectedId) setFeedbackId(selectedId);
    else {
      setFeedbackId(null);
      setEditor({ kind: "new" });
    }
  }
  function openLesson(selectedId: string) {
    setRecord(null);
    setFeedbackId(null);
    setLessonId(selectedId);
  }
  function openRecord(target: StudentActivity["target"]) {
    if (target.kind === "feedback") openFeedback(target.id);
    else if (target.kind === "lesson") openLesson(target.id);
    else setRecord(target);
  }
  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast(`${label}已复制`);
    } catch {
      toast("复制未成功，请选中内容复制", { tone: "error" });
    }
  }
  const currentStudent = student;
  const basicGroup = studentOverviewFieldGroups.find(
    (group) => group.title === "学生基本信息",
  );
  const otherOverviewGroups = studentOverviewFieldGroups.filter(
    (group) => group.title !== "学生基本信息",
  );
  function renderOverviewPanel(group: (typeof studentOverviewFieldGroups)[number]) {
    return (
      <Panel key={group.title} title={group.title}>
        <Details
          entries={group.fields
            .concat(
              group.title === "学生基本信息" && can("field.student_phone")
                ? [{ key: "email", label: "邮箱" }]
                : [],
            )
            .filter(
              (field) =>
                field.key !== "sourceSequence" &&
                (field.key !== "legacyComplaints" ||
                  can("feedback.view")),
            )
            .map((field): [string, ReactNode] => {
              const value = displayedValue(field.key);
              if (field.key === "phone" && currentStudent.phone)
                return [
                  field.label,
                  <span className="student-copy-value">
                    <span>
                      {can("field.student_phone") && showPhone
                        ? currentStudent.phone
                        : `****${currentStudent.phone.slice(-4)}`}
                    </span>
                    {can("field.student_phone") && (
                      <>
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => setShowPhone(!showPhone)}
                        >
                          {showPhone ? "隐藏" : "显示"}
                        </Button>
                        <Button
                          size="xs"
                          variant="ghost"
                          aria-label="复制手机号"
                          onClick={() =>
                            void copy(currentStudent.phone, "手机号")
                          }
                        >
                          <Copy size={13} />
                        </Button>
                      </>
                    )}
                  </span>,
                ];
              return [fieldLabels[field.key] || field.label, value];
            })}
        />
      </Panel>
    );
  }
  return (
    <div className="stack student-detail">
      <Button
        className="student-back"
        size="sm"
        variant="ghost"
        onClick={() => navigate("/students")}
      >
        <ArrowLeft size={15} />
        返回学员列表
      </Button>
      <header className="page-heading student-detail-heading">
        <div>
          <div className="student-name-status">
            <h1>{student.name}</h1>
            {card && <ProfileCard content={card} onClose={() => setCard(null)} />}
            <Badge
              tone={student.orderStatus === "正常" ? "success" : "neutral"}
            >
              {formatOrderStatusDisplay(student.orderStatus) || "订单状态未填写"}
            </Badge>
            {risk.frequentAbsence && (
              <Badge tone="danger">
                高危红标 · 近14天缺席 {risk.absenceCount} 次
              </Badge>
            )}
            {risk.frequentCancel && (
              <Badge tone="warning">
                预警黄标 · 近14天请假 {risk.cancelCount} 次
              </Badge>
            )}
          </div>
          <p>
            渠道：{student.channel || "未填写"} · 负责教务：
            {student.owner || "未填写"} · 所属队伍：{studentOrganization(data.accounts,student.owner,student.roster,student.ownerAccountId).team} · 所属组别：{studentOrganization(data.accounts,student.owner,student.roster,student.ownerAccountId).group}
          </p>
        </div>
        <div className="student-header-actions">
          {(canManageService || can("student.edit") || can("student.view")) && (
            <details className="student-more" ref={moreRef}>
              <summary>
                更多操作 <ChevronDown size={14} aria-hidden="true" />
              </summary>
              <div className="student-more-menu">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    if (moreRef.current) moreRef.current.open = false;
                    setOperationsOpen(true);
                  }}
                >
                  查看操作记录
                </Button>
                {can("student.edit") && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      if (moreRef.current) moreRef.current.open = false;
                      setHistoryOpen(true);
                    }}
                  >
                    补录／更正历史资料
                  </Button>
                )}
                {canManageService && (
                  <>
                    {!stopped && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => openAction("停课")}
                      >
                        办理停课
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => openAction("结课")}
                    >
                      办理结课
                    </Button>
                    {can("student.refund") && (
                      <div className="student-more-danger">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="student-refund-action"
                          onClick={() => openAction("退费")}
                        >
                          退费后停用服务
                        </Button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </details>
          )}
          <Button variant="ghost" onClick={() => setCard(studentProfileCard(student, data.lessons))}>查看学员画像信息</Button>
          {can("student.edit") && (
            <Button variant="primary" onClick={() => openAction("edit")}>
              编辑资料
            </Button>
          )}
        </div>
      </header>
      {stopped && (() => {
        const stopResults = student.serviceStopResults?.length
          ? student.serviceStopResults
          : statusRecord?.type === "退费"
            ? (statusRecord.serviceStopResults ?? [])
            : [];
        return (
          <div className="student-service-status" role="status">
            <strong>
              当前{formatOrderStatusDisplay(student.orderStatus || student.status)}
            </strong>
            <p>
              {statusRecord
                ? `${statusRecord.date} · ${statusRecord.content}`
                : "暂无办理说明"}
            </p>
            {stopResults.length > 0 && (
              <ul className="student-stop-results">
                {stopResults.map((item) => (
                  <li key={item.step}>
                    <div className="student-stop-result-head">
                      <span>{item.step}</span>
                      <Badge
                        tone={
                          item.status === "已完成"
                            ? "success"
                            : item.status === "待处理"
                              ? "danger"
                              : "warning"
                        }
                      >
                        {item.status}
                      </Badge>
                    </div>
                    <small>{item.detail}</small>
                  </li>
                ))}
              </ul>
            )}
            <div className="row wrap between">
              <small>
                历史课程、反馈和课时记录仍可查看。重新上课请先办理复课。
              </small>
              {can("student.reschedule") && (
                <Button variant="primary" onClick={() => openAction("在读")}>
                  办理复课
                </Button>
              )}
            </div>
          </div>
        );
      })()}
      <div className="student-detail-stats">
        <StatCard
          label={shared.length ? "账号共享剩余课时" : "剩余课时"}
          title="查看课时明细"
          value={
            packages.length ? `${packages.reduce((total, item) => total + item.balance, 0)} 课时${shared.length ? packages.length === 1 ? ` · ${shared[0].memberCount ?? shared[0].studentIds.length} 人共用` : " · 含共享套餐" : ""}` : `${student.balance} 课时`
          }
          note={
            student.orderStatus === "退款" ? (
              "账面余额保留，服务已停用"
            ) : undefined
          }
          onClick={() => setTab("credits")}
        />
        <StatCard
          label="当前老师"
          title="查看课程安排"
          value={currentTeacher}
          note={
            summary.scheduleText ? (
              <CardNote label="固定上课">{summary.scheduleText}</CardNote>
            ) : (
              "暂无固定上课安排"
            )
          }
          onClick={() => setTab("courses")}
        />
        <StatCard
          label="下节课"
          title={nextLesson ? "查看本节课程" : "查看课程安排"}
          value={
            nextLesson
              ? `${Number(nextLesson.date.slice(5, 7))}月${Number(nextLesson.date.slice(8, 10))}日 ${nextLesson.time}`
              : "暂无待上课程"
          }
          note={
            nextLesson ? (
              <CardNote label="本节时长">{nextLesson.duration} 分钟</CardNote>
            ) : (
              "可前往课程页安排课程"
            )
          }
          onClick={() =>
            nextLesson ? openLesson(nextLesson.id) : setTab("courses")
          }
        />
        <StatCard
          label="当前教材"
          title="查看学习进度"
          value={summary.progress.material || "未绑定教材"}
          note={
            <CardNote label="累计已完成">
              {completedLessonCount} 节
            </CardNote>
          }
          onClick={() => setTab("courses")}
        />
      </div>
      <div className="student-detail-tabs">
        <Tabs variant="underline" items={tabs} value={tab} onChange={setTab} />
      </div>
      {tab === "profile" && (
        <>
          <ClassInOperationFeedback studentId={student.id}/>
          {basicGroup && renderOverviewPanel(basicGroup)}
          <div className="profile-service-grid"><SurveyLink key={"survey-"+student.id} student={student}/><StudentClassIn key={student.id} student={student}/></div>
          <StudentClasses studentId={student.id}/>
          {otherOverviewGroups.map((group) => renderOverviewPanel(group))}
        </>
      )}
      {tab === "courses" && (
        <>
          <StudentCourses
            student={student}
            onReschedule={(selectedId) => openAction("reschedule", selectedId)}
            onOpenLesson={openLesson}
            onSchedule={() =>
              navigate(`/schedule?student=${encodeURIComponent(student.id)}`)
            }
            onChangeTeacher={() => openAction("changeTeacher")}
          />
        </>
      )}
      {tab === "service" && (
        <>
          <StudentService
            student={student}
            onOpen={openRecord}
            onVisit={() => openAction("visit")}
            onFeedback={() => openFeedback()}
          />
        </>
      )}
      {tab === "credits" && (
        <StudentCredits
          student={student}
          onAction={openAction}
          onRenew={() => openAction("credit", undefined, undefined, "续费")}
          onOpen={setRecord}
        />
      )}
      {student.roster && (
        (tab === "profile" ? [
          ["学习背景", ["是否有坚持拍周一视频","对体系了解程度","加入体系时间","备注"]]
        ] : tab === "courses" ? [["教学记录", ["换老师原因","6月","7月","8月","9月","10月","11月上课状态","11月"]]]
          : tab === "service" ? [["回访记录", ["首三节课回访","二次回访","首月回访"]]]
          : tab === "credits" ? [["续费记录", ["停课日期","拉群日期（充值）","套餐共用","续费次数","应跟进月份","续费套餐","续费跟进日期","续费状态","实际续费日期","不续费原因"]]] : []
        ).map(([title, keys]) => <Panel key={String(title)} title={String(title)}><Details entries={(keys as string[]).map(k=>[k,rosterValues(student,data)[k] || "未填写"])}/></Panel>)
      )}
      {operationsOpen && (
        <Drawer
          open
          title="操作记录"
          description={student.name}
          onClose={() => setOperationsOpen(false)}
          width={640}
        >
          <div className="student-detail-timeline">
            {events.length ? (
              [...events]
                .sort((a, b) =>
                  (b.recordedAt || b.date).localeCompare(
                    a.recordedAt || a.date,
                  ),
                )
                .map((item) => (
                  <article key={item.id}>
                    <div className="row between">
                      <strong>{item.type}</strong>
                      <small>
                        {item.date} · {item.operator || "经办人未记录"}
                      </small>
                    </div>
                    <p>{item.content}</p>
                  </article>
                ))
            ) : (
              <p className="muted">暂无操作记录</p>
            )}
            {events.length < totalStudentEvents && (
              <div className="row center">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setAuditPageSize((n) => n + 50)}
                >
                  加载更多（已显示 {events.length} / {totalStudentEvents} 条）
                </Button>
              </div>
            )}
          </div>
        </Drawer>
      )}
      {historyOpen && (
        <StudentHistoryEditor
          student={student}
          onClose={() => setHistoryOpen(false)}
        />
      )}
      {action && (
        <StudentActionModal
          student={student}
          action={action}
          initialLessonId={initialLessonId}
          initialFeedbackId={initialFeedbackId}
          initialKind={initialCreditKind}
          onFeedback={openFeedback}
          onClose={() => {
            setAction(null);
            setInitialCreditKind(undefined);
          }}
        />
      )}
      {lessonId && (
        <StudentLessonDrawer
          lessonId={lessonId}
          onClose={() => setLessonId(null)}
          onReschedule={(selectedId) => openAction("reschedule", selectedId)}
        />
      )}
      {feedbackId && (
        <StudentFeedbackDrawer
          key={feedbackId}
          id={feedbackId}
          onClose={() => setFeedbackId(null)}
          onOpenFull={(selectedId) =>
            navigate(`/feedback/${encodeURIComponent(selectedId)}`)
          }
        />
      )}
      {editor && (
        <FeedbackEditor
          key={editor.kind === "edit" ? editor.id : "new"}
          record={
            editor.kind === "edit"
              ? data.feedback.find((item) => item.id === editor.id)
              : undefined
          }
          studentId={student.id}
          lockStudent
          onClose={() => setEditor(null)}
          onSaved={() => setEditor(null)}
        />
      )}
      <StudentRecordDrawer
        student={student}
        target={record}
        onClose={() => setRecord(null)}
        onOpenFeedback={openFeedback}
        onOpenLesson={openLesson}
        onOpen={setRecord}
      />
    </div>
  );
}
