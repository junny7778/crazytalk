import { businessMode, businessRequest } from "@crazytalk/shared/react";
import { DatePicker } from "@crazytalk/ui";
import StudentProfileEditor from "./StudentProfileEditor";
import ScreenshotUploader from "./ScreenshotUploader";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { refundMembers } from "../../../../packages/shared/src/businessEffects";
import { useDemo } from "@crazytalk/shared/react";
import {
  type Student,
  type Command,
  type FeedbackScreenshot,
  DEMO_TODAY,
  findChangeTeacherBlockingLessons,
  findStudentLifecycleBlockingLessons,
  operationsNow,
  getStudentSummary,
  teacherName,
  isLessonWithin3hCutoff,
  schedulingNow,
  availabilitySummary,
  currentVisitMonth,
  findActiveNotRenewingForStudent,
  findActivePendingRenewalForStudent,
  VISIT_TAGS,
  type VisitTag,
} from "@crazytalk/shared";
import {
  Select,
  Button,
  Modal,
  Drawer,
  Field,
  Badge,
  useToast,
} from "@crazytalk/ui";
import {
  ArrowUpRight,
  CalendarDays,
  BookOpen,
  Phone,
  Copy,
} from "lucide-react";
import "./student-actions.css";
export type StudentAction =
  | "credit"
  | "changeTeacher"
  | "visit"
  | "停课"
  | "在读"
  | "结课"
  | "退费"
  | "edit"
  | "referral"
  | "compensate";
function defaultRenewalDateTime() {
  const hhmm = new Date(operationsNow() + 8 * 3600_000).toISOString().slice(11, 16);
  return `${DEMO_TODAY}T${hhmm}`;
}

export function StudentActionModal({
  student,
  action,
  onClose,
  initialLessonId,
  initialFeedbackId,
  initialVisitMonth,
  initialKind,
  initialVisitTags,
}: {
  student: Student;
  action: StudentAction | null;
  onClose: () => void;
  initialLessonId?: string;
  initialFeedbackId?: string;
  initialVisitMonth?: string;
  initialKind?: "新购" | "续费" | "补偿" | "赠送";
  initialVisitTags?: VisitTag[];
  onFeedback?: (feedbackId?: string) => void;
}) {
  const { data, act, can } = useDemo();
  const toast = useToast();
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const navigate = useNavigate();
  const [kind, setKind] = useState("新购");
  const isNewPurchase = kind === "新购";
  const isRenewal = kind === "续费";
  const isPurchase = isNewPurchase || isRenewal;
  const memberOrders = (data.orders ?? []).filter(order => order.studentIds.includes(student.id));
  function memberName(id: string) {
    const name = data.students.find(s => s.id === id)?.name ?? id;
    return data.students.filter(s => s.name === name).length > 1 ? `${name}（${id}）` : name;
  }
  const linkedAccount = data.classInAccounts?.find(account => account.studentIds.includes(student.id));
  const sharedMembers = linkedAccount?.studentIds.filter(id => id !== student.id) ?? [];
  const isCredit = action === "credit" || action === "compensate";
  const [stars, setStars] = useState(0);
  const [classStatusStars, setClassStatusStars] = useState(0);
  const [visitMonth, setVisitMonth] = useState(initialVisitMonth || currentVisitMonth());
  const [visitTags, setVisitTags] = useState<VisitTag[]>([]);
  const [visitScreenshots, setVisitScreenshots] = useState<FeedbackScreenshot[]>([]);
  const [visitUploading, setVisitUploading] = useState(false);
  const [visitScreenshotError, setVisitScreenshotError] = useState("");
  const [markNotRenewing, setMarkNotRenewing] = useState(false);
  const [notRenewedReason, setNotRenewedReason] = useState("");
  const [units, setUnits] = useState(72);
  const [amount, setAmount] = useState("");
  const orderKey = useRef("");

  const [businessDate, setBusinessDate] = useState(DEMO_TODAY);
  const [renewalDateTime, setRenewalDateTime] = useState(defaultRenewalDateTime);
  const [feedbackId, setFeedbackId] = useState("");
  const [referrerId, setReferrerId] = useState("");
  const [note, setNote] = useState("");
  const [teacherId, setTeacher] = useState(student.teacherId || (businessMode() ? data.teachers[0]?.id || "" : "t1"));
  const [ack, setAck] = useState(false);
  const [error, setError] = useState("");
  const [visitAttempted, setVisitAttempted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submitLock = useRef(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const initialValues = useRef("");
  const targetTeacher = data.teachers.find((t) => t.id === teacherId);
  const future = data.lessons
    .filter(
      (l) =>
        l.studentId === student.id &&
        l.date >= DEMO_TODAY &&
        l.status === "未开始",
    )
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const nowMs = schedulingNow();
  useEffect(() => {
    setError("");
    setVisitAttempted(false);
    setStars(0);
    setClassStatusStars(0);
    setVisitScreenshots([]);
    setVisitUploading(false);
    setVisitScreenshotError("");
    const resolvedVisitMonth = initialVisitMonth || currentVisitMonth();
    setVisitMonth(resolvedVisitMonth);
    setVisitTags(initialVisitTags ?? []);
    setMarkNotRenewing(false);
    setNotRenewedReason("");
    const nextKind = action === "compensate" ? "补偿" : initialKind || "新购";
    setUnits(
      action === "compensate"
        ? 1
        : nextKind === "新购"
          ? 72
          : nextKind === "续费"
            ? 5
            : 1,
    );
    setAmount("");
    setRenewalDateTime(defaultRenewalDateTime());
    orderKey.current=crypto.randomUUID();
    setNote("");
    setAck(false);
    const nextFeedbackId = data.feedback.some(
      (item) => item.id === initialFeedbackId && item.studentId === student.id,
    )
      ? initialFeedbackId || ""
      : "";
    setFeedbackId(nextFeedbackId);
    setKind(nextKind);
    setReferrerId("");
    setBusinessDate(DEMO_TODAY);
    const nextTeacher =
      student.teacherId || (businessMode() ? data.teachers[0]?.id || "" : "t1");
    setTeacher(nextTeacher);
    initialValues.current = JSON.stringify({
      stars: 0,
      classStatusStars: 0,
      visitMonth: resolvedVisitMonth,
      visitTags: [],
      visitScreenshots: [],
      units: action === "compensate" ? 1 : 72,
      kind: nextKind,
      businessDate: DEMO_TODAY,
      feedbackId: nextFeedbackId,
      referrerId: "",
      note: "",
      teacherId: nextTeacher,
      ack: false,
    });
    setConfirmDiscard(false);
  }, [action, student.id, initialLessonId, initialFeedbackId, initialVisitMonth, initialKind, initialVisitTags]);
  useEffect(() => {
    setAck(false);
  }, [teacherId]);
  const blockingUnstartedLessons =
    action === "changeTeacher"
      ? findChangeTeacherBlockingLessons(data, student.id, teacherId, nowMs)
      : action === "停课" || action === "结课" || action === "退费"
        ? findStudentLifecycleBlockingLessons(data, student.id, action, nowMs)
        : [];
  const blockedByUnstartedLessons = blockingUnstartedLessons.length > 0;
  function requestClose() {
    if (action === "credit" || action === "visit") {
      onClose();
      return;
    }
    const changed =
      visitUploading ||
      JSON.stringify({
        stars,
        classStatusStars,
        visitMonth,
        visitTags,
        visitScreenshots,
        units,
        kind,
        businessDate,
        feedbackId,
        referrerId,
        note,
        teacherId,
        ack,
      }) !== initialValues.current;
    if (changed) setConfirmDiscard(true);
    else onClose();
  }
  const titles: Record<StudentAction, string> = {
    credit: `给 ${student.name} 加课时`,
    compensate: "登记补偿课时",
    changeTeacher: `给 ${student.name} 换老师`,
    visit: "记录回访",
    停课: "办理停课",
    在读: "办理复课",
    结课: "办理结课",
    退费: "退费后停用服务",
    edit: "编辑学员资料",
    referral: "登记转介绍关系",
  };
  const visitScreenshotRequired = [1, 2, 5].includes(stars);
  const hasRenewalFollowUpTag = visitTags.includes("续费跟进");
  const activePendingRenewal =
    action === "visit"
      ? findActivePendingRenewalForStudent(data, student.id)
      : undefined;
  const activeNotRenewingRenewal =
    action === "visit" && !activePendingRenewal
      ? findActiveNotRenewingForStudent(data, student.id)
      : undefined;
  const canMarkNotRenewingInVisit =
    action === "visit" &&
    hasRenewalFollowUpTag &&
    !activeNotRenewingRenewal &&
    (Boolean(activePendingRenewal) ||
      !["停课", "结课", "退费"].includes(student.status));
  async function submit() {
    if (!action || submitLock.current) return;
    if (
      action === "visit" &&
      (!stars ||
        !note.trim() ||
        (visitScreenshotRequired && visitScreenshots.length === 0) ||
        (markNotRenewing && canMarkNotRenewingInVisit && !notRenewedReason.trim()))
    ) {
      setVisitAttempted(true);
      return;
    }
    submitLock.current = true;
    setSubmitting(true);
    try {
      if (
        initialFeedbackId &&
        !data.feedback.some(
          (item) =>
            item.id === initialFeedbackId && item.studentId === student.id,
        )
      )
        throw new Error("这条反馈不属于当前学员，请重新打开补偿操作");
      let cmd: Command;
      switch (action) {
        case "credit":
        case "compensate":
          if (isPurchase) {
            if (isNewPurchase && units !== 72 && units !== 144) throw new Error("新购请选择 72 或 144 课时套餐");
            if (isRenewal && (!Number.isFinite(units) || units <= 0)) throw new Error("请填写大于 0 的续费课时数");
            const parsedAmount = amount.trim() === "" ? undefined : Number(amount);
            if (parsedAmount !== undefined && (!Number.isFinite(parsedAmount) || parsedAmount < 0))
              throw new Error("实收金额需为非负数");
            let effectiveDate = businessDate;
            let occurredIso: string | undefined;
            if (isRenewal) {
              const normalized = renewalDateTime.trim();
              if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(normalized)) {
                throw new Error("请填写有效的续费时间");
              }
              effectiveDate = normalized.slice(0, 10);
              occurredIso =
                normalized.length === 16
                  ? `${normalized}:00+08:00`
                  : `${normalized}+08:00`;
            }
            cmd = memberOrders.length
              ? { type: "credit.add", purchaseId: orderKey.current, studentId: student.id, units, kind, date: effectiveDate, note, ...(parsedAmount !== undefined ? { amount: parsedAmount } : {}), ...(occurredIso ? { occurredAt: occurredIso } : {}) }
              : { type: "order.buy", id: orderKey.current, studentId: student.id, studentIds: [student.id], units, kind, date: effectiveDate, note, ...(parsedAmount !== undefined ? { amount: parsedAmount } : {}), ...(occurredIso ? { occurredAt: occurredIso } : {}) };
            break;
          }
          cmd = {
            type: "credit.add",
            studentId: student.id,
            units,
            kind,
            note,
            date: businessDate,
            ...(feedbackId ? { feedbackId } : {}),
          };
          break;
        case "referral":
          if (!referrerId) throw new Error("请选择介绍人");
          cmd = {
            type: "referral.add",
            studentId: student.id,
            referrerStudentId: referrerId,
            date: businessDate,
            note,
          };
          break;
        case "edit":
          return;
        case "visit":
          cmd = {
            type: "service.add",
            studentId: student.id,
            content: note,
            stars,
            ...(classStatusStars ? { classStatusStars } : {}),
            month: visitMonth,
            ...(visitTags.length ? { tags: visitTags } : {}),
            ...(visitScreenshots.length
              ? {
                  evidence: visitScreenshots[0].dataUrl,
                  screenshots: visitScreenshots,
                }
              : {}),
            ...(markNotRenewing && canMarkNotRenewingInVisit
              ? {
                  markNotRenewing: true,
                  notRenewedReason: notRenewedReason.trim(),
                }
              : {}),
          };
          break;
        case "changeTeacher":
          if (!ack) throw new Error("请确认已与学员和老师沟通本次调整");
          cmd = {
            type: "lesson.changeTeacher",
            studentId: student.id,
            originalTeacherId: teacherId,
            reason: note,
            confirmedTeacher: ack,
            confirmationNote: note,
          };
          break;
        default:
          if (!ack) throw new Error("请先确认已与学员沟通本次变更");
          cmd = {
            type: "student.lifecycle",
            studentId: student.id,
            status: action,
            reason: note,
          };
      }
      const r = await act(cmd);
      if (!mounted.current) return;
      toast(
        action === "visit"
          ? markNotRenewing && canMarkNotRenewingInVisit
            ? `已为 ${student.name} 添加回访并标记为不续费`
            : `已为 ${student.name} 添加回访`
          : r.message,
      );
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "请检查填写内容");
    } finally {
      submitLock.current = false;
      setSubmitting(false);
    }
  }
  if (action === "edit")
    return <StudentProfileEditor student={student} onClose={onClose} />;
  return (
    <Modal
      open={!!action}
      onClose={submitting ? onClose : requestClose}
      title={action ? titles[action] : ""}
      description={
        action === "visit" || isCredit
          ? undefined
          : `${student.name}${student.groupName ? ` · ${student.groupName}` : ""}`
      }
      footer={
        <>
          <Button onClick={submitting ? onClose : requestClose}>
            {submitting ? "关闭" : "取消"}
          </Button>
          <Button
            loading={submitting}
            disabled={
              submitting ||
              visitUploading ||
              (isCredit && memberOrders.length > 1) ||
              blockedByUnstartedLessons
            }
            variant={action === "退费" ? "danger-solid" : "primary"}
            onClick={submit}
          >
            {submitting ? (action === "changeTeacher" ? "正在解除排课关系" : "正在处理") : <>确认
            {isCredit
              ? `加 ${units} 课时`
              : action === "退费"
                ? "停用服务"
                : "保存"}</>}
          </Button>
        </>
      }
    >
      <div {...(submitting ? { inert: "" } : {})} className={isCredit ? "stack student-credit-form" : "stack"}>
        {action === "visit" && <p>学员姓名：{student.name}</p>}
        {action === "credit" && <Field label="加课时方式">
          <div className="row wrap">
            {["新购", "续费",
              ...(can("credit.compensate") ? ["补偿", "赠送"] : [])].map(t =>
                <Button key={t} size="sm" variant={kind === t ? "primary" : "secondary"}
                  onClick={() => { setKind(t); setUnits(t === "新购" ? 72 : t === "续费" ? 5 : 1); setError(""); }}>
                  {t}
                </Button>)}
          </div>
        </Field>}
        {isCredit && memberOrders.length > 1 && <p>该学员有多份历史余额，请先核实历史余额并重新关联 ClassIn 账号。</p>}
        {isCredit && sharedMembers.length > 0 && <p className="student-credit-sharing-note">本次课时将由{sharedMembers.map(memberName).join("、")}共同使用。</p>}
        {isCredit && (
          <>
            {["结课", "停课"].includes(student.status) && (
              <p className="muted">
                本次仅登记课时，服务状态保持不变；重新上课请办理复课。
              </p>
            )}
            {isNewPurchase ? (
              <Field label="购买课时">
                <Select value={String(units)} onValueChange={value => setUnits(Number(value))}>
                  <option value="72">72 课时</option>
                  <option value="144">144 课时</option>
                </Select>
              </Field>
            ) : isRenewal ? (
              <Field label="续费课时数" required hint="支持输入小额课节（如 5 节），也可快捷点选常用套餐。">
                <div className="stack">
                  <input
                    aria-label="续费课时数"
                    type="number"
                    min="0.5"
                    step="any"
                    value={units}
                    onChange={e => setUnits(Number(e.target.value))}
                  />
                  <div className="row wrap">
                    {[5, 10, 24, 72, 144].map((preset) => (
                      <Button
                        key={preset}
                        size="xs"
                        variant={units === preset ? "primary" : "ghost"}
                        onClick={() => setUnits(preset)}
                      >
                        {preset} 节
                      </Button>
                    ))}
                  </div>
                </div>
              </Field>
            ) : (
              <Field label="课时数" required>
                <input aria-label="课时数" type="number" min="0" step="any" value={units} onChange={e=>setUnits(Number(e.target.value))}/>
              </Field>
            )}
            {isPurchase && (
              <Field label="实收金额（元，选填）">
                <input
                  aria-label="实收金额"
                  type="number"
                  min="0"
                  step="any"
                  placeholder="用于渠道/项目结算统计，未知可留空"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </Field>
            )}
            {memberOrders.length === 1 && <div className="inset">当前剩余 {student.balance} 课时 · {memberOrders[0].studentIds.map(memberName).join("、")}</div>}
            {kind === "补偿" && (
              <Field
                label="关联反馈"
                hint="可关联本学员的投诉或反馈，便于核对补偿原因。"
              >
                <Select
                  aria-label="关联反馈"
                  value={feedbackId}
                  onValueChange={setFeedbackId}
                >
                  <option value="">不关联反馈</option>
                  {data.feedback
                    .filter((feedback) => feedback.studentId === student.id)
                    .map((feedback) => (
                      <option value={feedback.id} key={feedback.id}>
                        {feedback.date} · {feedback.content}
                      </option>
                    ))}
                </Select>
              </Field>
            )}
          </>
        )}
        {((isCredit && !isRenewal) || action === "referral") && (
          <Field label="业务日期" required>
            <DatePicker
              placeholder="业务日期"
              mode="date"
              value={businessDate}
              onValueChange={(nextValue) => setBusinessDate(nextValue)}
            />
          </Field>
        )}
        {isCredit && isRenewal && (
          <Field
            label="续费时间（北京时间）"
            required
            hint="用于记录续费日期、归属统计月份及精准匹配续费前最后一位授课老师；支持补录历史时间。"
          >
            <input
              aria-label="续费时间"
              type="datetime-local"
              value={renewalDateTime}
              onChange={(e) => setRenewalDateTime(e.target.value)}
            />
          </Field>
        )}
        {action === "referral" && (
          <>
            <p className="muted">
              被介绍学员：{student.name}。关系登记不会自动赠课或充值。
            </p>
            <Field label="介绍人" required>
              <Select
                aria-label="介绍人"
                value={referrerId}
                onValueChange={setReferrerId}
                searchable
              >
                <option value="">请选择介绍人</option>
                {data.students
                  .filter((item) => item.id !== student.id)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                      {item.groupName ? ` · ${item.groupName}` : ""}
                    </option>
                  ))}
              </Select>
            </Field>
          </>
        )}
        {action === "changeTeacher" && (
          <Field label="要更换的原老师" required>
            <Select
              value={teacherId}
              onValueChange={(value) => setTeacher(value)}
            >
              {data.teachers
                .filter((t) => t.id === student.teacherId || future.some(l => l.teacherId === t.id) || data.slotLocks?.some(l => l.studentId === student.id && l.teacherId === t.id))
                .map((t) => (
                  <option value={t.id} key={t.id}>
                    {t.name} · {t.so}
                  </option>
                ))}
            </Select>
          </Field>
        )}
        {action === "changeTeacher" && targetTeacher && (
          <small>老师常规时间：{availabilitySummary(targetTeacher)}</small>
        )}
        {action === "changeTeacher" && (
          <div className="student-change-preview" aria-label="换老师影响预览">
            {blockedByUnstartedLessons ? (
              <>
                <strong className="danger">
                  原老师 {teacherName(data, teacherId)} 名下仍有{" "}
                  {blockingUnstartedLessons.length} 节未开始课程，暂不可办理换老师
                </strong>
                <ul>
                  {blockingUnstartedLessons.map((lesson) => {
                    const within3h = isLessonWithin3hCutoff(lesson, nowMs);
                    return (
                      <li key={lesson.id}>
                        {lesson.date} {lesson.time} · {lesson.duration} 分钟{" "}
                        <Badge tone={within3h ? "danger" : "info"}>
                          {within3h ? "距开课不足 3h" : "≥3h 可去取消"}
                        </Badge>
                      </li>
                    );
                  })}
                </ul>
                <p>
                  请先在上课记录/学员课表中取消上述未开始课程（≥3h 可选「CS 发起 → 换老师」免扣取消；&lt;3h 不可按换老师取消），完成后再办理换老师。
                </p>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    onClose();
                    navigate(`/lessons?student=${encodeURIComponent(student.id)}&status=待上课`);
                  }}
                >
                  去取消相关课程
                </Button>
              </>
            ) : (
              <>
                <strong>
                  已确认 {teacherName(data, teacherId)} 名下无未开始预约，可办理换老师
                </strong>
                <p>
                  确认后将解除与原老师的排课关系并释放临时锁定，可到排课页面重新选择老师、日期和时间。
                </p>
              </>
            )}
          </div>
        )}
        {action === "changeTeacher" && (
          <small>
            新预约将重新选择老师和时间，并生成新的课程记录。
          </small>
        )}
        {action === "visit" && (
          <>
            <Field label="回访月份" required>
              <DatePicker
                placeholder="选择回访月份"
                mode="month"
                value={visitMonth}
                onValueChange={(nextValue) =>
                  setVisitMonth(nextValue || currentVisitMonth())
                }
              />
            </Field>
            <div className="form-grid">
              <Field
                label="综合评价"
                required
                error={visitAttempted && !stars ? "请选择综合评价星级" : undefined}
              >
                <Select value={String(stars)} onValueChange={(v) => setStars(Number(v))}>
                  <option value="0">请选择星级</option>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={String(n)}>
                      {n} 星
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="上课状态">
                <Select
                  value={String(classStatusStars)}
                  onValueChange={(v) => setClassStatusStars(Number(v))}
                >
                  <option value="0">请选择星级（选填）</option>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={String(n)}>
                      {n} 星
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field label="回访标签" hint="按需勾选本次回访对应的节点标签（可多选）">
              <div className="visit-tag-grid" role="group" aria-label="回访标签">
                {VISIT_TAGS.map((tag) => {
                  const checked = visitTags.includes(tag);
                  return (
                    <label
                      key={tag}
                      className={`select-row visit-tag-option${checked ? " is-checked" : ""}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          const nextTags = visitTags.includes(tag)
                            ? visitTags.filter((item) => item !== tag)
                            : VISIT_TAGS.filter(
                                (candidate) =>
                                  candidate === tag ||
                                  visitTags.includes(candidate),
                              );
                          setVisitTags(nextTags);
                          if (!nextTags.includes("续费跟进")) {
                            setMarkNotRenewing(false);
                            setNotRenewedReason("");
                          }
                        }}
                      />
                      {tag}
                    </label>
                  );
                })}
              </div>
            </Field>
            <Field
              label="反馈截图"
              required={visitScreenshotRequired}
              error={
                visitScreenshotError ||
                (visitAttempted &&
                visitScreenshotRequired &&
                visitScreenshots.length === 0
                  ? "1、2、5 星回访请至少上传 1 张反馈截图"
                  : undefined)
              }
            >
              <ScreenshotUploader
                value={visitScreenshots}
                onChange={(next) => {
                  setVisitScreenshotError("");
                  setVisitScreenshots(next);
                }}
                onError={setVisitScreenshotError}
                uploading={visitUploading}
                onUploadingChange={setVisitUploading}
                pasteActive={action === "visit" && !confirmDiscard && !submitting}
                inputLabel="反馈截图"
              />
            </Field>
          </>
        )}
        {
          <Field
            label={action === "visit" ? "回访内容" : "备注 / 原因"}
            error={action === "visit" && visitAttempted && !note.trim() ? "请填写回访内容" : undefined}
            required={
              (!isCredit && action !== "referral") ||
              (isCredit && ["补偿", "赠送"].includes(kind))
            }
          >
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                action === "visit"
                  ? "这次沟通了什么？下一步需要跟进什么？"
                  : "填写本次操作的说明"
              }
            />
          </Field>
        }
        {canMarkNotRenewingInVisit && (
          <div className="inset stack">
            <label className="select-row">
              <input
                type="checkbox"
                checked={markNotRenewing}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setMarkNotRenewing(checked);
                  if (!checked) setNotRenewedReason("");
                }}
              />
              同时将本轮续费标记为「不续费」
            </label>
            {markNotRenewing && (
              <Field
                label="不续费原因"
                required
                error={
                  visitAttempted && !notRenewedReason.trim()
                    ? "请填写不续费原因"
                    : undefined
                }
              >
                <textarea
                  aria-label="不续费原因"
                  rows={2}
                  value={notRenewedReason}
                  onChange={(e) => setNotRenewedReason(e.target.value)}
                  placeholder="请填写学员明确不续费的原因"
                />
              </Field>
            )}
          </div>
        )}
        {action === "visit" && hasRenewalFollowUpTag && activeNotRenewingRenewal && (
          <div className="inset">
            <small className="muted">
              本轮已标记为「不续费」（原因：
              {activeNotRenewingRenewal.notRenewedReason || "未填写"}
              ），可在续费视图或课时续费页恢复待续费。
            </small>
          </div>
        )}
        {[
          "停课",
          "结课",
          "退费",
          "在读",
          "changeTeacher",
        ].includes(action || "") && (
          <>
            <div className="inset">
              <strong>确认后系统会：</strong>
              <ul>
                {action === "退费" ? (
                  <>
                    <li>{businessMode() ? "账号共享课时清零，所有关联学员停止排课，保留账号及历史记录" : "订单状态更新为退款，保留历史记录和账面课时余额"}</li>
                    <li>需先取消当前学员{businessMode() ? "及共享账号关联学员" : ""}全部未开始课程后，方可办理退费停用</li>
                    {businessMode() && <li>关联学员：{[...refundMembers(data, student.id)].map(memberName).join("、")}</li>}
                    <li>停用处理结果可在服务跟进的对应退费记录中查看</li>
                    <li>{businessMode() ? "本次清零课时并登记服务停用，不执行资金支付退款" : "本次仅登记服务状态，不执行资金退款"}</li>
                  </>
                ) : action === "停课" || action === "结课" ? (
                  <>
                    <li>订单状态改为{action}，保留剩余课时</li>
                    <li>需先取消全部未开始课程后，方可办理{action}</li>
                  </>
                ) : action === "在读" ? (
                  <li>
                    订单状态恢复为正常，可重新安排课程；不自动恢复已取消课程
                  </li>
                ) : (
                  <>
                    <li>更新学员和老师的上课安排</li>
                    <li>保留本次调整原因和记录</li>
                  </>
                )}
              </ul>
              {blockedByUnstartedLessons && action !== "changeTeacher" && (
                  <div className="stack" style={{ marginTop: 8 }}>
                    <p className="danger" role="alert">
                      仍有 {blockingUnstartedLessons.length} 节未开始课程未取消，请先取消后再办理{action}：
                    </p>
                    <ul>
                      {blockingUnstartedLessons.map((lesson) => {
                        const within3h = isLessonWithin3hCutoff(lesson, nowMs);
                        return (
                          <li key={lesson.id}>
                            {lesson.date} {lesson.time} ·{" "}
                            {teacherName(data, lesson.teacherId)}{" "}
                            <Badge tone={within3h ? "danger" : "info"}>
                              {within3h ? "距开课不足 3h" : "≥3h 可去取消"}
                            </Badge>
                          </li>
                        );
                      })}
                    </ul>
                    <div>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          onClose();
                          navigate(`/lessons?student=${encodeURIComponent(student.id)}&status=待上课`);
                        }}
                      >
                        去取消相关课程
                      </Button>
                    </div>
                  </div>
                )}
            </div>
            <label className="select-row">
              <input
                type="checkbox"
                checked={ack}
                onChange={(e) => setAck(e.target.checked)}
              />
              我已与学员和老师确认本次变更
            </label>
          </>
        )}
        {confirmDiscard && (
          <Modal
            open
            width={400}
            onClose={() => setConfirmDiscard(false)}
            title="放弃未保存的内容？"
            footer={
              <>
                <Button onClick={() => setConfirmDiscard(false)}>
                  继续填写
                </Button>
                <Button variant="danger" onClick={onClose}>
                  放弃修改
                </Button>
              </>
            }
          >
            <p>尚未保存的填写内容将不会保留。</p>
          </Modal>
        )}
        {error && (
          <div className="notice" role="alert">
            {error}
          </div>
        )}
      </div>
    </Modal>
  );
}
export function StudentQuickView({
  id,
  onClose,
  onFeedback,
  onOpenLesson,
}: {
  id: string | null;
  onClose: () => void;
  onFeedback?: (feedbackId?: string) => void;
  onOpenLesson?: (lessonId: string) => void;
}) {
  const { data, can } = useDemo();
  const navigate = useNavigate();
  const toast = useToast();
  const [action, setAction] = useState<StudentAction | null>(null);
  const s = data.students.find(
    (s) => s.id === (data.studentIdAliases?.[id || ""] ?? id),
  );
  if (!s) return null;
  const summary = getStudentSummary(data, s.id);
  const next = data.lessons
    .filter(
      (l) =>
        l.studentId === s.id && l.date >= DEMO_TODAY && l.status === "未开始",
    )
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))[0];
  const recentFeedback = (can("feedback.view") ? data.feedback : [])
    .filter((item) => item.studentId === s.id)
    .sort((first, second) => second.date.localeCompare(first.date))[0];
  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast(`${label}已复制`);
    } catch {
      toast("复制未成功，请选择文字复制");
    }
  }
  return (
    <>
      <Drawer
        open={!!id}
        onClose={onClose}
        width={440}
        title={s.name}
        description={[
          s.groupName,
          s.channel,
          s.owner ? `负责教务 ${s.owner}` : "",
        ]
          .filter(Boolean)
          .join(" · ")}
        footer={
          <div className="row wrap">
            {can("schedule.view") &&
              can("schedule.create") &&
              !["停课", "结课", "退费"].includes(s.status) && (
                <Button
                  size="sm"
                  onClick={() => {
                    onClose();
                    navigate(`/schedule?student=${encodeURIComponent(s.id)}`);
                  }}
                >
                  排课
                </Button>
              )}
            {can("student.reschedule") &&
              !["停课", "结课", "退费"].includes(s.status) && (
                <Button size="sm" onClick={() => setAction("changeTeacher")}>
                  换老师
                </Button>
              )}
            {can("feedback.create") && (
              <Button
                size="sm"
                onClick={() => {
                  if (onFeedback) {
                    onFeedback();
                    return;
                  }
                  onClose();
                  navigate(`/feedback?new=1&student=${s.id}`);
                }}
              >
                登记反馈
              </Button>
            )}
            {can("student.edit") && (
              <Button size="sm" onClick={() => setAction("visit")}>
                回访
              </Button>
            )}
            {can("credit.add") && s.status !== "退费" && (
              <Button
                size="sm"
                variant="primary"
                onClick={() => setAction("credit")}
              >
                加课时
              </Button>
            )}
          </div>
        }
      >
        <div className="stack">
          <div className="row between">
            <Badge tone={s.status === "在读" ? "success" : "warning"}>
              {s.orderStatus || "订单状态未填写"}
            </Badge>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                onClose();
                navigate(`/students/${s.id}`);
              }}
            >
              打开完整档案 <ArrowUpRight size={14} />
            </Button>
          </div>
          <div className="inset">
            <small>剩余课时</small>
            <div className="stat-value">
              {s.balance}
              <span style={{ fontSize: 14, fontWeight: 400 }}> 课时</span>
            </div>
          </div>
          <div className="inset">
            <div className="row">
              <CalendarDays size={16} />
              <strong>下节课</strong>
            </div>
            <p style={{ marginTop: 12 }}>
              {next ? `${next.date} ${next.time}` : "还没有安排下一节课"}
            </p>
            <small>
              {next
                ? `${teacherName(data, next.teacherId)} · ${next.duration} 分钟 · ${next.material}`
                : "可以到排课管理找一位合适的老师"}
            </small>
            {next && onOpenLesson && (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => onOpenLesson(next.id)}
              >
                查看这节课
              </Button>
            )}
          </div>
          <div className="inset">
            <div className="row">
              <BookOpen size={16} />
              <strong>学习进度</strong>
            </div>
            <p style={{ marginTop: 12 }}>
              {summary.progress.material || "未填写教材"} · 累计已完成{" "}
              {
                data.lessons.filter(
                  (lesson) =>
                    lesson.studentId === s.id && lesson.status === "已完成",
                ).length
              }{" "}
              节
            </p>
            <small>
              上课老师：
              {s.teacherId
                ? summary.teacher.name || "暂未安排老师"
                : s.teacherName || "未填写"}
            </small>
            <small>上课时间：{summary.scheduleText || "暂无固定安排"}</small>
          </div>
          <div>
            <small>最近反馈</small>
            {recentFeedback ? (
              <>
                <div className="row between" style={{ marginTop: 8 }}>
                  <span>
                    {recentFeedback.date} · {recentFeedback.rating}
                  </span>
                  <Badge
                    tone={
                      recentFeedback.status === "已完成" ? "success" : "warning"
                    }
                  >
                    {recentFeedback.status}
                  </Badge>
                </div>
                <p>{recentFeedback.content || "未填写内容"}</p>
                {recentFeedback.categories.length > 0 && (
                  <small>{recentFeedback.categories.join("、")}</small>
                )}
                {can("feedback.view") && (
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() =>
                      onFeedback
                        ? onFeedback(recentFeedback.id)
                        : navigate(`/feedback/${recentFeedback.id}`)
                    }
                  >
                    查看反馈
                  </Button>
                )}
              </>
            ) : (
              <p>
                {can("feedback.view") ? "暂无反馈" : "当前角色无权查看反馈"}
              </p>
            )}
          </div>
          <div className="row muted">
            <Phone size={14} />
            {s.phone
              ? can("field.student_phone")
                ? s.phone
                : `****${s.phone.slice(-4)}`
              : "手机号码未填写"}
            {s.phone && can("field.student_phone") && (
              <Button
                size="xs"
                variant="ghost"
                aria-label="复制手机号"
                onClick={() => void copy(s.phone, "手机号")}
              >
                <Copy size={13} />
              </Button>
            )}
          </div>
          {s.groupName && (
            <div className="row muted">
              <span>{s.groupName}</span>
              <Button
                size="xs"
                variant="ghost"
                aria-label="复制学生群名"
                onClick={() => void copy(s.groupName, "学生群名")}
              >
                <Copy size={13} />
              </Button>
            </div>
          )}
        </div>
      </Drawer>
      <StudentActionModal
        student={s}
        action={action}
        onClose={() => setAction(null)}
      />
    </>
  );
}
export function NewStudentModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  return open ? <StudentProfileEditor onClose={onClose} /> : null;
}
