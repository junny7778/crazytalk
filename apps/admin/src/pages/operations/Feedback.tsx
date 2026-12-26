import { getStateIndexes, operationsNow, organizationView } from "@crazytalk/shared";
import ListPagination, { useListPage } from "../../components/ListPagination";
import FeedbackContentPreview from "../../components/FeedbackContentPreview";
import FeedbackHistory from "../../components/FeedbackHistory";
import { ImageLightbox } from "../../components/ImageLightbox";
import LessonDetailView from "../../components/LessonDetailView";
import { useStudentEvents } from "../../lib/useStudentEvents";
import { DatePicker } from "@crazytalk/ui";
import DataTransferButton from "../../components/DataTransferButton";
import { useEffect, useState, type ReactNode } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  ArrowLeft,
  MessageSquarePlus,
  Pencil,
  Plus,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { useDemo } from "@crazytalk/shared/react";
import {
  DEMO_TODAY,
  lessonPayPeriod,
  rulesForPeriod,
  type Feedback as FeedbackRecord,
} from "@crazytalk/shared";
import {
  Badge,
  Button,
  EmptyState,
  Drawer,
  Field,
  Modal,
  PageHeader,
  Panel,
  SearchInput,
  Select,
  Tabs,
} from "@crazytalk/ui";
import FeedbackEditor, {
  customerProgresses,
  processingResults,
  feedbackCategories,
  feedbackGrades,
  feedbackStages,
  OptionalSelect,
} from "./FeedbackEditor";
import { exportCsv, money, tone, useBusinessAction } from "./common";
import "./operations.css";
import "./feedback.css";

function Value({
  label,
  children,
  wide = false,
}: {
  label: string;
  children?: ReactNode;
  wide?: boolean;
}) {
  return (
    <div className={`feedback-value ${wide ? "is-wide" : ""}`}>
      <dt>{label}</dt>
      <dd>{children || <span className="muted">未填写</span>}</dd>
    </div>
  );
}
function TeacherMeasures({ feedback }: { feedback: FeedbackRecord }) {
  const { data, can } = useDemo();
  const run = useBusinessAction();
  const [open, setOpen] = useState(false);
  const [measures, setMeasures] = useState<string[]>(["提醒"]);
  const [note, setNote] = useState("");
  const [amount, setAmount] = useState(50);
  const [separate, setSeparate] = useState(false);
  const [saving, setSaving] = useState(false);
  const isComplaint = feedback.rating === "差评";
  const complaintRatioPct = Math.round(
    (rulesForPeriod(data, lessonPayPeriod(feedback.tmDate || feedback.date))
      .complaintRatio ?? 1) * 100,
  );
  const actions = data.actions.filter(
    (action) => action.feedbackId === feedback.id,
  );
  return (
    <Panel
      title="关联处理措施"
      action={
        can("feedback.verdict") && (
          <Button size="sm" onClick={() => setOpen(true)}>
            <Plus size={14} />
            添加处理措施
          </Button>
        )
      }
    >
      {actions.length ? (
        <div className="feedback-history">
          {actions.map((action) => (
            <div key={action.id}>
              <div className="row between">
                <strong>
                  {action.type}
                  {action.amount > 0 && can("field.pay_amount")
                    ? ` · ${money(action.amount)}`
                    : ""}
                </strong>
                <Badge tone={tone(action.status)}>{action.status}</Badge>
              </div>
              <p>{action.reason}</p>
              {action.type === "扣款" &&
                isComplaint &&
                feedback.tmResult === "处理成功" && (
                  <small className="muted">
                    差评扣款以薪资单按涉事课酬 {complaintRatioPct}% 核算为准，不重复计入此处金额。
                  </small>
                )}
              <small>{action.date}</small>
            </div>
          ))}
        </div>
      ) : (
        <p className="feedback-empty-note">暂无关联处理措施。</p>
      )}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="添加处理措施"
        footer={
          <>
            <Button disabled={saving} onClick={() => setOpen(false)}>取消</Button>
            <Button
              variant="primary"
              disabled={
                saving ||
                !note.trim() ||
                !measures.length ||
                (measures.includes("扣款") && amount <= 0)
              }
              onClick={async () => {
                if (saving) return;
                setSaving(true);
                try {
                  await run(
                    {
                      type: "feedback.measures",
                      id: feedback.id,
                      measures,
                      amount: measures.includes("扣款") ? amount : 0,
                      note,
                      separateDeduction: separate,
                      deductionConfirmed: can("teacher_action.deduct"),
                    },
                    () => {
                      setOpen(false);
                      setNote("");
                      setSeparate(false);
                    },
                  );
                } finally {
                  setSaving(false);
                }
              }}
            >
              {saving ? "保存中…" : "保存处理措施"}
            </Button>
          </>
        }
      >
        <div className="stack">
          <Field label="处理措施">
            <div className="ops-measures">
              {[
                "提醒",
                "培训",
                "警告信",
                "最后警告",
                "鼓励",
                "表扬",
                ...(can("teacher_action.deduct") || can("teacher_action.create")
                  ? isComplaint
                    ? []
                    : ["扣款"]
                  : []),
              ].map((item) => (
                <label className="select-row" key={item}>
                  <input
                    type="checkbox"
                    checked={measures.includes(item)}
                    onChange={(event) =>
                      setMeasures((current) =>
                        event.target.checked
                          ? [...current, item]
                          : current.filter((value) => value !== item),
                      )
                    }
                  />
                  {item}
                </label>
              ))}
            </div>
          </Field>
          {isComplaint && (
            <div className="notice">
              差评经 TM 判定「处理成功」后，薪资系统将按规则自动扣除涉事课酬的 {complaintRatioPct}%（缺席课为 ₱0），无需在此录入固定扣款金额。
            </div>
          )}
          {measures.includes("扣款") && (
            <>
              <Field label="扣款金额（菲律宾比索）">
                <input
                  type="number"
                  min={1}
                  value={amount}
                  onChange={(event) => setAmount(Number(event.target.value))}
                />
              </Field>
              <div className="notice">
                <div>
                  请先核对同一事件的考勤和反馈扣款，避免重复记录。
                  {data.actions
                    .filter(
                      (action) =>
                        action.teacherId === feedback.teacherId &&
                        action.type === "扣款" &&
                        action.status !== "已作废",
                    )
                    .map((action) => (
                      <p key={action.id}>
                        {action.date} ·{" "}
                        {can("field.pay_amount")
                          ? money(action.amount)
                          : "已有扣款"}{" "}
                        · {action.reason}
                      </p>
                    ))}
                  <label className="select-row">
                    <input
                      type="checkbox"
                      checked={separate}
                      onChange={(event) => setSeparate(event.target.checked)}
                    />
                    已确认是另一件事，需要单独扣款
                  </label>
                </div>
              </div>
            </>
          )}
          <Field label="措施说明" required>
            <textarea
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="记录原因、具体安排和需要跟进的事项"
            />
          </Field>
        </div>
      </Modal>
    </Panel>
  );
}
type ProcessingAction = "customer" | "tm" | "follow";

export function Processing({
  feedback,
  onDirtyChange,
  initialAction,
  onClose,
}: {
  feedback: FeedbackRecord;
  initialAction?: ProcessingAction;
  onClose?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { data, can } = useDemo();
  const indexes = getStateIndexes(data);
  const run = useBusinessAction();
  const [action, setAction] = useState<ProcessingAction | undefined>(initialAction);
  const [offsetOpen, setOffsetOpen] = useState(false);
  const [offsetMethod, setOffsetMethod] = useState<"学员好评抵消" | "优质上课片段抵消">("学员好评抵消");
  const [offsetRefId, setOffsetRefId] = useState("");
  const [offsetNote, setOffsetNote] = useState("");
  const [savingAction, setSavingAction] = useState(false);
  const verifiedPraises = (indexes.feedbackByTeacherId.get(feedback.teacherId) ?? []).filter(
    (item) =>
      item.rating === "好评" &&
      item.tmResult === "处理成功",
  );
  const editingCustomer = action === "customer";
  const editingTM = action === "tm";
  const addingFollow = action === "follow";
  function closeAction() {
    setAction(undefined);
    onClose?.();
  }
  const [progress, setProgress] = useState(feedback.customerProgress);
  const [customerResult, setCustomerResult] = useState(feedback.customerResult);
  const [customerNote, setCustomerNote] = useState(feedback.processNote);
  const [joint, setJoint] = useState(feedback.jointVerdict);
  const [result, setResult] = useState(feedback.tmResult);
  const [date, setDate] = useState(feedback.tmDate);
  const [tmNote, setTMNote] = useState(feedback.tmNote);
  const [followSection, setFollowSection] = useState<"客服处理" | "TM跟进">(
    can("feedback.process") ? "客服处理" : "TM跟进",
  );
  const [follow, setFollow] = useState("");
  const dirty =
    progress !== feedback.customerProgress ||
    customerResult !== feedback.customerResult ||
    customerNote !== feedback.processNote ||
    joint !== feedback.jointVerdict ||
    result !== feedback.tmResult ||
    date !== feedback.tmDate ||
    tmNote !== feedback.tmNote ||
    !!follow;
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  return (
    <>
      {!initialAction && <>
      <Panel
        title="客服处理"
        action={
          can("feedback.process") ? (
            !editingCustomer && (
              <Button
                size="sm"
                onClick={() => {
                  setProgress(feedback.customerProgress);
                  setCustomerResult(feedback.customerResult);
                  setCustomerNote(feedback.processNote);
                  setAction("customer");
                }}
              >
                更新客服处理
              </Button>
            )
          ) : (
            <Badge>仅查看</Badge>
          )
        }
      >
        {!feedback.customerProgress &&
        !feedback.customerResult &&
        !feedback.processNote ? (
          <p className="muted">尚未处理</p>
        ) : (
          <dl className="feedback-value-grid">
            <Value label="客服处理进度">{feedback.customerProgress}</Value>
            <Value label="客服处理结果">{feedback.customerResult}</Value>
            <Value label="客服备注" wide>
              {feedback.processNote}
            </Value>
          </dl>
        )}
      </Panel>
      <Panel
        title="TM 判定与跟进"
        action={
          can("feedback.verdict") ? (
            !editingTM && (
              <Button
                size="sm"
                onClick={() => {
                  setJoint(feedback.jointVerdict);
                  setResult(feedback.tmResult);
                  setDate(feedback.tmDate);
                  setTMNote(feedback.tmNote);
                  setAction("tm");
                }}
              >
                更新 TM 判定
              </Button>
            )
          ) : (
            <Badge>仅查看</Badge>
          )
        }
      >
        {!feedback.jointVerdict &&
        !feedback.tmResult &&
        !feedback.tmDate &&
        !feedback.tmNote ? (
          <p className="muted">尚未判定</p>
        ) : (
          <dl className="feedback-value-grid">
            <Value label="客服与 TM 判定等级">{feedback.jointVerdict}</Value>
            <Value label="TM处理结果">{feedback.tmResult}</Value>
            <Value label="TM处理日期">{feedback.tmDate}</Value>
            <Value label="TM判定说明" wide>
              {feedback.tmNote}
            </Value>
          </dl>
        )}
      </Panel>
      <Panel
        title="跟进历史"
        action={
          (can("feedback.process") || can("feedback.verdict")) &&
          !addingFollow && (
            <Button size="sm" onClick={() => setAction("follow")}>
              添加跟进
            </Button>
          )
        }
      >
        <FeedbackHistory entries={feedback.followUps} />
      </Panel>
      {feedback.rating === "差评" && (
        <Panel
          title="差评抵消记录"
          action={
            can("feedback.verdict") && (
              <Button size="sm" onClick={() => setOffsetOpen(true)}>
                登记抵消
              </Button>
            )
          }
        >
          <div className="stack-sm">
            <small className="muted">
              差评抵消仅作申诉留痕，不追溯撤销已产生的扣款或全勤奖影响。
            </small>
            {feedback.offsets?.length ? (
              <ul className="stack-xs">
                {feedback.offsets.map((off) => (
                  <li key={off.id} className="inset">
                    <strong>{off.method}</strong> · {off.date} · {off.operator}
                    {off.referenceId ? ` · 关联好评 ${off.referenceId}` : ""}
                    <div>{off.note}</div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">暂无差评抵消记录</p>
            )}
          </div>
        </Panel>
      )}
      <Modal
        open={offsetOpen && can("feedback.verdict")}
        title="登记差评抵消"
        onClose={() => setOffsetOpen(false)}
        width={520}
      >
        <form
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault();
            if (savingAction) return;
            setSavingAction(true);
            try {
              await run(
                {
                  type: "feedback.offset",
                  id: feedback.id,
                  method: offsetMethod,
                  referenceId:
                    offsetMethod === "学员好评抵消" && offsetRefId
                      ? offsetRefId
                      : undefined,
                  note: offsetNote,
                },
                () => {
                  setOffsetNote("");
                  setOffsetRefId("");
                  setOffsetOpen(false);
                },
              );
            } finally {
              setSavingAction(false);
            }
          }}
        >
          <Field label="抵消方式" required>
            <Select
              aria-label="抵消方式"
              value={offsetMethod}
              onValueChange={(v) =>
                setOffsetMethod(
                  v === "优质上课片段抵消" ? "优质上课片段抵消" : "学员好评抵消",
                )
              }
            >
              <option value="学员好评抵消">学员好评抵消</option>
              <option value="优质上课片段抵消">优质上课片段抵消</option>
            </Select>
          </Field>
          {offsetMethod === "学员好评抵消" && (
            <Field label="关联 TM 已通过好评（选填）">
              <Select
                aria-label="关联好评"
                value={offsetRefId}
                onValueChange={setOffsetRefId}
              >
                <option value="">不关联具体记录</option>
                {verifiedPraises.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.tmDate || p.date} · {p.content.slice(0, 24)}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="抵消说明" required>
            <textarea
              rows={3}
              required
              value={offsetNote}
              onChange={(e) => setOffsetNote(e.target.value)}
              placeholder="填写申诉依据与核验说明"
            />
          </Field>
          <div className="row wrap">
            <Button disabled={savingAction} onClick={() => setOffsetOpen(false)}>取消</Button>
            <Button type="submit" variant="primary" disabled={savingAction}>
              {savingAction ? "保存中…" : "保存抵消记录"}
            </Button>
          </div>
        </form>
      </Modal>
      </>}
      <Modal
        open={can("feedback.process") && editingCustomer}
        title="更新客服处理"
        onClose={() => {
          setProgress(feedback.customerProgress);
          setCustomerResult(feedback.customerResult);
          setCustomerNote(feedback.processNote);
          closeAction();
        }}
        width={640}
      >
        <div className="stack">
          <div className="feedback-form-grid">
            <Field label="客服处理进度">
              <OptionalSelect
                label="客服处理进度"
                value={progress}
                onChange={setProgress}
                options={customerProgresses}
              />
            </Field>
            <Field label="客服处理结果">
              <OptionalSelect
                label="客服处理结果"
                value={customerResult}
                onChange={setCustomerResult}
                options={processingResults}
              />
            </Field>
          </div>
          <Field label="客服备注">
            <textarea
              rows={3}
              value={customerNote}
              onChange={(event) => setCustomerNote(event.target.value)}
              placeholder="记录核实情况、与学员的沟通及后续安排"
            />
          </Field>
          <div className="row wrap">
            <Button
              variant="primary"
              disabled={savingAction}
              onClick={async () => {
                if (savingAction) return;
                setSavingAction(true);
                try {
                  await run(
                    {
                      type: "feedback.customer",
                      id: feedback.id,
                      progress,
                      result: customerResult,
                      note: customerNote,
                    },
                    closeAction,
                  );
                } finally {
                  setSavingAction(false);
                }
              }}
            >
              {savingAction ? "保存中…" : "保存客服处理"}
            </Button>
            <Button
              onClick={() => {
                setProgress(feedback.customerProgress);
                setCustomerResult(feedback.customerResult);
                setCustomerNote(feedback.processNote);
                closeAction();
              }}
            >
              取消客服编辑
            </Button>
          </div>
        </div>
      </Modal>
      <Modal
        open={can("feedback.verdict") && editingTM}
        title="更新 TM 判定"
        onClose={() => {
          setJoint(feedback.jointVerdict);
          setResult(feedback.tmResult);
          setDate(feedback.tmDate);
          setTMNote(feedback.tmNote);
          closeAction();
        }}
        width={640}
      >
        <div className="stack">
          <div className="feedback-form-grid">
            <Field label="客服与 TM 判定等级">
              <OptionalSelect
                label="客服与 TM 判定等级"
                value={joint}
                onChange={setJoint}
                options={feedbackGrades}
              />
            </Field>
            <Field label="TM处理结果">
              <OptionalSelect
                label="TM处理结果"
                value={result}
                onChange={(next) => {
                  setResult(next);
                  if (next === "处理成功" && !date) setDate(DEMO_TODAY);
                }}
                options={processingResults}
              />
            </Field>
            <Field label="TM处理日期" required={result === "处理成功"}>
              <DatePicker
                placeholder="TM处理日期"
                mode="date"
                value={date}
                onValueChange={(nextValue) => setDate(nextValue)}
              />
            </Field>
          </div>
          <Field label="TM判定说明">
            <textarea
              rows={4}
              value={tmNote}
              onChange={(event) => setTMNote(event.target.value)}
              placeholder="记录核实依据、判定说明及后续跟进"
            />
          </Field>
          <div className="row wrap">
            <Button
              variant="primary"
              disabled={savingAction}
              onClick={async () => {
                if (savingAction) return;
                setSavingAction(true);
                try {
                  await run(
                    {
                      type: "feedback.tm",
                      id: feedback.id,
                      jointVerdict: joint,
                      result,
                      date,
                      note: tmNote,
                    },
                    closeAction,
                  );
                } finally {
                  setSavingAction(false);
                }
              }}
            >
              {savingAction ? "保存中…" : "保存 TM 判定"}
            </Button>
            <Button
              onClick={() => {
                setJoint(feedback.jointVerdict);
                setResult(feedback.tmResult);
                setDate(feedback.tmDate);
                setTMNote(feedback.tmNote);
                closeAction();
              }}
            >
              取消 TM 编辑
            </Button>
            <small>
              好评经 TM 审核通过后自动完结；差评经 TM 判定后不会自动结单，需联系学员确认对处理方案无异议后手动「确认结单」。
            </small>
          </div>
        </div>
      </Modal>
      <Modal
        open={
          addingFollow && (can("feedback.process") || can("feedback.verdict"))
        }
        title="添加跟进"
        onClose={() => {
          setFollow("");
          closeAction();
        }}
        width={640}
      >
        <div className="feedback-follow-form">
          <Field label="记录归属">
            <Select
              value={followSection}
              onValueChange={(value) => {
                if (value === "客服处理" || value === "TM跟进")
                  setFollowSection(value);
              }}
            >
              {can("feedback.process") && <option>客服处理</option>}
              {can("feedback.verdict") && <option>TM跟进</option>}
            </Select>
          </Field>
          <Field label="追加跟进内容">
            <textarea
              value={follow}
              onChange={(event) => setFollow(event.target.value)}
              placeholder="补充新的沟通结果，不覆盖此前记录"
            />
          </Field>
          <Button
            disabled={savingAction || !follow.trim()}
            onClick={async () => {
              if (savingAction) return;
              setSavingAction(true);
              try {
                await run(
                  {
                    type: "feedback.followUp",
                    id: feedback.id,
                    section: followSection,
                    content: follow,
                  },
                  () => {
                    setFollow("");
                    closeAction();
                  },
                );
              } finally {
                setSavingAction(false);
              }
            }}
          >
            {savingAction ? "保存中…" : "保存跟进"}
          </Button>
          <Button
            onClick={() => {
              setFollow("");
              closeAction();
            }}
          >
            取消添加
          </Button>
        </div>
      </Modal>
    </>
  );
}
const columnOptions = [
  { id: "entrySource", label: "发起来源" },
  { id: "studentId", label: "学员 ID" },
  { id: "source", label: "反馈来源" },
  { id: "project", label: "当前项目" },
  { id: "channel", label: "当前渠道" },
  { id: "owner", label: "教务" },
  { id: "so", label: "SO" },
  { id: "rating", label: "评价" },
  { id: "category", label: "问题分类" },
  { id: "content", label: "反馈内容" },
  { id: "repeat", label: "重复反馈" },
  { id: "stage", label: "反馈阶段" },
  { id: "grade", label: "反馈等级" },
  { id: "customer", label: "客服处理进度" },
  { id: "customerResult", label: "客服处理结果" },
  { id: "tm", label: "TM 判定" },
  { id: "tmDate", label: "TM处理日期" },
];
function FeedbackContext({ feedback }: { feedback: FeedbackRecord }) {
  const { data: allData, can } = useDemo();
  const data = allData;
  const indexes = getStateIndexes(data);
  const run = useBusinessAction();
  const [selecting, setSelecting] = useState(false);
  const [linkingLesson, setLinkingLesson] = useState(false);
  const [selected, setSelected] = useState(feedback.lessonId);
  const [viewing, setViewing] = useState(false);
  const [history, setHistory] = useState(false);
  const [lightbox, setLightbox] = useState<{ src: string; caption?: string } | null>(null);
  const lesson = feedback.lessonId ? indexes.lessonsById.get(feedback.lessonId) : undefined;
  const { events: lessonEvents } = useStudentEvents(lesson?.studentId ?? "", {
    relatedType: "lesson",
    relatedId: lesson?.id,
    enabled: viewing && !!lesson,
    pageSize: 50,
  });
  const lessons = (indexes.lessonsByStudentId.get(feedback.studentId) ?? [])
    .filter((item) => item.teacherId === feedback.teacherId)
    .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
  const related = (feedback.teacherId ? (indexes.feedbackByTeacherId.get(feedback.teacherId) ?? []) : [])
    .filter((item) => item.id !== feedback.id)
    .sort((a, b) => b.date.localeCompare(a.date));
  return (
    <div className="feedback-context-inline">
      <div className="row wrap">
        <span className="muted">关联课程：</span>
        <span>
          {lesson
            ? `${lesson.date} ${lesson.time} · ${lesson.material || "未填写教材"}`
            : "未关联"}
        </span>
        {lesson && (
          <Button size="xs" variant="ghost" onClick={() => setViewing(true)}>
            查看课程
          </Button>
        )}
        {can("feedback.create") && (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              setSelected(feedback.lessonId);
              setSelecting(true);
            }}
          >
            {lesson ? "更换关联" : "关联课程"}
          </Button>
        )}
      </div>
      <div className="row wrap">
        <span className="muted">老师历史反馈：</span>
        {related.length ? (
          <Button size="xs" variant="ghost" onClick={() => setHistory(true)}>
            其他反馈（{related.length}）
          </Button>
        ) : (
          <span className="muted">该老师暂无其他反馈</span>
        )}
      </div>
      <Modal
        open={selecting}
        title="关联课程"
        width={600}
        onClose={() => setSelecting(false)}
        footer={
          <>
            <Button disabled={linkingLesson} onClick={() => setSelecting(false)}>取消</Button>
            <Button
              variant="primary"
              disabled={linkingLesson || selected === feedback.lessonId}
              onClick={async () => {
                if (linkingLesson) return;
                setLinkingLesson(true);
                try {
                  await run(
                    {
                      type: "feedback.edit",
                      id: feedback.id,
                      feedback: { ...feedback, lessonId: selected },
                    },
                    () => setSelecting(false),
                  );
                } finally {
                  setLinkingLesson(false);
                }
              }}
            >
              {linkingLesson ? "保存中…" : "保存关联"}
            </Button>
          </>
        }
      >
        <Field
          label="选择课程"
          hint="仅展示当前学员与反馈老师的课程，避免关联到其他老师。"
        >
          <Select value={selected} onValueChange={setSelected} searchable>
            <option value="">不关联具体课程</option>
            {lessons.map((item) => (
              <option key={item.id} value={item.id}>
                {item.date} {item.time} · {item.material || "未填写教材"}
              </option>
            ))}
          </Select>
        </Field>
        {!lessons.length && <p className="muted">暂无可关联课程。</p>}
      </Modal>
      <Drawer
        open={history}
        title="同老师的其他反馈"
        onClose={() => setHistory(false)}
      >
        <div className="stack-sm">
          {related.map((item) => (
            <Link
              className="feedback-related"
              key={item.id}
              to={`/feedback/${item.id}`}
              onClick={() => setHistory(false)}
            >
              <strong>
                {indexes.studentsById.get(item.studentId)?.name || "学员"}{" "}
                · {item.rating}
              </strong>
              <small>{item.date}</small>
              <span>{item.content || "未填写原话"}</span>
            </Link>
          ))}
        </div>
      </Drawer>
      <Drawer
        open={viewing}
        title="关联课程详情"
        width={640}
        onClose={() => setViewing(false)}
        footer={<Button onClick={() => setViewing(false)}>关闭</Button>}
      >
        {lesson && (
          <LessonDetailView
            lesson={lesson}
            data={data}
            allData={allData}
            now={operationsNow()}
            events={lessonEvents}
            canViewFeedback={can("feedback.view")}
            currentFeedbackId={feedback.id}
            onNavigateFeedback={() => setViewing(false)}
            onImageZoom={(src, caption) => setLightbox({ src, caption })}
          />
        )}
      </Drawer>
      <ImageLightbox
        src={lightbox?.src ?? null}
        caption={lightbox?.caption}
        onClose={() => setLightbox(null)}
      />
    </div>
  );
}

const feedbackPriority: Record<FeedbackRecord["status"], number> = {
  待处理: 0,
  处理中: 1,
  等待判定: 1,
  已完成: 2,
};

export default function Feedback() {
  const { data: allData, can } = useDemo();
  const navigate = useNavigate();
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const data=organizationView(allData,params);
  const indexes = getStateIndexes(data);
  const run = useBusinessAction();
  const [editor, setEditor] = useState<"new" | "edit" | null>(
    params.get("new") === "1" ? "new" : null,
  );
  const [more, setMore] = useState(false);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [columns, setColumns] = useState([
    "entrySource",
    "grade",
    "rating",
    "category",
    "content",
    "customer",
    "tm",
  ]);
  const [quickAction, setQuickAction] = useState<{ id: string; action: ProcessingAction } | null>(null);
  const quickRecord = data.feedback.find(item => item.id === quickAction?.id);
  const [preview, setPreview] = useState<string | null>(null);
  const [closeModalOpen, setCloseModalOpen] = useState(false);
  const [closeNote, setCloseNote] = useState("");
  const [closingFeedback, setClosingFeedback] = useState(false);
  const [confirmingActionId, setConfirmingActionId] = useState<string | null>(null);
  const tab = params.get("tab") === "actions" ? "actions" : "records";
  const requestedView = params.get("view");
  const view = requestedView === "等我处理" ? "待处理" : requestedView || "全部";
  const query = params.get("q") || "";
  const gradesParam = params.get("grades");
  const legacyGradeParam = params.get("grade") || "";
  const entryParam = params.get("entry") || "";
  const selectedGrades =
    gradesParam && gradesParam !== "all"
      ? gradesParam.split(",").filter(Boolean)
      : legacyGradeParam
        ? [legacyGradeParam]
        : [];
  const gradeFilterValue =
    selectedGrades.length > 0 ? selectedGrades : ["all"];
  const feedback = data.feedback.find((item) => item.id === id);
  const student = (studentId: string) => indexes.studentsById.get(studentId);
  const teacher = (teacherId: string) => indexes.teachersById.get(teacherId);
  const source = (item: FeedbackRecord) => item.source;
  const teacherLabel = (item: FeedbackRecord) => item.teacherName;
  const so = (item: FeedbackRecord) => item.so;
  useEffect(() => {
    if (params.get("new") === "1") setEditor("new");
  }, [params]);
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    value ? next.set(key, value) : next.delete(key);
    setParams(next);
  };
  const applyGradeSelection = (nextSelection: string[]) => {
    const next = new URLSearchParams(params);
    next.delete("grade");
    if (
      nextSelection.includes("all") &&
      !gradeFilterValue.includes("all")
    ) {
      next.delete("grades");
    } else {
      const picked = nextSelection.filter((item) =>
        feedbackGrades.includes(item),
      );
      if (picked.length > 0) {
        next.set("grades", picked.join(","));
      } else {
        next.delete("grades");
      }
    }
    listPage0.setPage(1);
    setParams(next);
  };
  const closeEditor = () => {
    setEditor(null);
    if (params.has("new")) {
      const next = new URLSearchParams(params);
      next.delete("new");
      setParams(next);
    }
  };
  const matchesEntryFilter = (item: FeedbackRecord) => {
    const itemEntry = item.entrySource === "classin" ? "classin" : "cs";
    return !entryParam || itemEntry === entryParam;
  };
  const matchesGradeScope = (item: FeedbackRecord) => {
    if (selectedGrades.length > 0) return selectedGrades.includes(item.grade);
    return true;
  };
  const filtered = data.feedback
    .filter(
      (item) =>
        (!params.get("from") || item.date >= params.get("from")!) &&
        (!params.get("to") || item.date <= params.get("to")!) &&
        (!params.get("project") || source(item) === params.get("project")) &&
        (!params.get("owner") || item.owner === params.get("owner")) &&
        (!params.get("teacher") || item.teacherId === params.get("teacher")) &&
        (!params.get("so") || so(item) === params.get("so")) &&
        (!params.get("rating") || item.rating === params.get("rating")) &&
        matchesEntryFilter(item) &&
        matchesGradeScope(item) &&
        (!params.get("stage") || item.stage === params.get("stage")) &&
        (!params.get("customer") ||
          item.customerProgress === params.get("customer")) &&
        (!params.get("tm") || item.tmResult === params.get("tm")) &&
        (!params.get("category") ||
          feedbackCategories(item).some((path) =>
            path.includes(params.get("category")!),
          )) &&
        (view === "全部" ||
          (view === "未完成" && item.status !== "已完成") ||
          item.status === view) &&
        (!query ||
          `${item.studentId} ${student(item.studentId)?.name} ${teacherLabel(item)} ${item.content} ${feedbackCategories(item).join(" ")} ${item.processNote} ${item.tmNote} ${item.followUps.map((entry) => entry.content).join(" ")}`
            .toLowerCase()
            .includes(query.toLowerCase())),
    )
    .sort((a, b) => feedbackPriority[a.status] - feedbackPriority[b.status] || b.date.localeCompare(a.date));
  const listPage0 = useListPage(filtered);
  const exportRecords = () =>
    exportCsv("学生反馈", [
      [
        "反馈日期",
        "反馈来源",
        "当前项目",
        "当前渠道",
        "教务",
        "学员 ID",
        "学员名称",
        "反馈阶段",
        "反馈等级",
        "一级分类",
        "二级分类",
        "三级分类",
        "评价分类",
        "学员反馈（原话）",
        "老师名字 Tutor Name",
        "SO",
        "客服处理进度",
        "客服备注",
        "客服处理结果",
        "截图",
        "客服&TM判定结果",
        "TM判定",
        "TM处理日期",
        "TM跟进记录",
      ],
      ...filtered.map((item) => {
        const paths = feedbackCategories(item).map((path) =>
          path.split(/\s*\/\s*/),
        );
        return [
          item.date,
          source(item),
          student(item.studentId)?.project || "",
          student(item.studentId)?.channel || "",
          item.owner,
          item.studentId || "",
          student(item.studentId)?.name || "",
          item.stage,
          item.grade,
          ...[0, 1, 2].map((index) =>
            [...new Set(paths.map((path) => path[index]).filter(Boolean))].join(
              "；",
            ),
          ),
          item.rating,
          item.content,
          teacherLabel(item),
          so(item),
          item.customerProgress,
          item.processNote,
          item.customerResult,
          item.screenshots.map((shot) => shot.name).join("；"),
          item.jointVerdict,
          item.tmResult,
          item.tmDate,
          item.tmNote,
        ];
      }),
    ]);
  const activeFilters = view !== "全部" || [
    "from",
    "to",
    "project",
    "owner",
    "teacher",
    "so",
    "rating",
    "grade",
    "grades",
    "entry",
    "stage",
    "customer",
    "tm",
    "category",
  ].some((key) => params.has(key));
  return (
    <div className="stack">
      {feedback ? (
        <>
          <Link className="row muted" to="/feedback">
            <ArrowLeft size={14} />
            返回反馈列表
          </Link>
          <PageHeader
            title={`${student(feedback.studentId)?.name || "学员"} 的反馈`}
            action={
              <>
                <Badge tone={feedback.status === "已完成" ? "success" : "warning"}>
                  {feedback.status}
                </Badge>
                {feedback.status !== "已完成" && can("feedback.process") && (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      setCloseNote(feedback.processNote || "");
                      setCloseModalOpen(true);
                    }}
                  >
                    确认结单
                  </Button>
                )}
                {can("feedback.create") && (
                  <Button
                    variant={feedback.status !== "已完成" && can("feedback.process") ? "secondary" : "primary"}
                    size="sm"
                    onClick={() => setEditor("edit")}
                  >
                    <Pencil size={14} />
                    编辑反馈资料
                  </Button>
                )}
              </>
            }
          />
          <div className="feedback-record-layout">
            <div className="stack">
              <Panel title="基本信息">
                <dl className="feedback-value-grid">
                  <Value label="反馈日期">{feedback.date}</Value>
                  <Value label="发起来源">
                    <Badge tone={feedback.entrySource === "classin" ? "info" : "neutral"}>
                      {feedback.entrySource === "classin" ? "ClassIn 课后评价" : "CS 发起"}
                    </Badge>
                  </Value>
                  <Value label="项目／渠道">{source(feedback)}</Value>
                  <Value label="教务">{feedback.owner}</Value>
                  <Value label="学员 ID">
                    <Link to={`/students/${feedback.studentId}`}>
                      {feedback.studentId}
                    </Link>
                  </Value>
                  <Value label="老师">
                    <Link to={`/teachers/${feedback.teacherId}`}>
                      {teacherLabel(feedback)}
                    </Link>
                  </Value>
                  <Value label="SO">{so(feedback)}</Value>
                </dl>
                <FeedbackContext key={feedback.id} feedback={feedback} />
              </Panel>
              <Panel title="反馈内容">
                <div className="row wrap feedback-detail-tags">
                  <Badge
                    tone={
                      feedback.rating === "好评"
                        ? "success"
                        : feedback.rating === "差评"
                          ? "danger"
                          : "neutral"
                    }
                  >
                    {feedback.rating}
                  </Badge>
                  {feedback.stage && <span>反馈阶段：{feedback.stage}</span>}
                  {feedback.grade && <span>反馈等级：{feedback.grade}</span>}
                  {feedback.repeat && <Badge tone="warning">重复反馈</Badge>}
                </div>
                <div className="feedback-category-paths">
                  {feedbackCategories(feedback).map((path) => (
                    <p key={path}>{path.split(/\s*\/\s*/).join(" › ")}</p>
                  ))}
                </div>
                <dl className="feedback-value-grid">
                  <Value label="学员反馈（原话）" wide>
                    {feedback.content}
                  </Value>
                  {feedback.screenshots.length > 0 && (
                    <Value label="截图" wide>
                      {feedback.screenshots.length ? (
                        <div className="feedback-screenshots">
                          {feedback.screenshots.map((shot) => (
                            <div key={shot.id}>
                              <button
                                onClick={() => setPreview(shot.dataUrl)}
                                aria-label={`预览 ${shot.name}`}
                              >
                                <img src={shot.dataUrl} alt={shot.name} />
                              </button>
                              <small>{shot.name}</small>
                            </div>
                          ))}
                        </div>
                      ) : undefined}
                    </Value>
                  )}
                </dl>
              </Panel>
              <Processing key={feedback.id} feedback={feedback} />
              <TeacherMeasures
                key={`measures-${feedback.id}`}
                feedback={feedback}
              />
            </div>
          </div>
        </>
      ) : id ? (
        <EmptyState
          title="没有找到这条反馈"
        />
      ) : (
        <>
          <PageHeader
            title="反馈"
            description="登记学生反馈，查看客服处理与 TM 跟进结果。"
            action={
              <>
                {can("feedback.export") && (
                  <DataTransferButton
                    direction="export"
                    size="sm"
                    onClick={exportRecords}
                  />
                )}
                {can("feedback.create") && (
                  <Button variant="primary" onClick={() => setEditor("new")}>
                    <MessageSquarePlus size={16} />
                    登记反馈
                  </Button>
                )}
              </>
            }
          />
          <Tabs
            value={tab}
            onChange={(value) => update("tab", value)}
            items={[
              {
                value: "records",
                label: "反馈记录",
                count: data.feedback.length,
              },
              {
                value: "actions",
                label: "处理记录",
                count: data.actions.length,
              },
            ]}
          />
          {params.has("from") && (
            <Panel>
              <div className="row between wrap">
                <small>
                  看板筛选：{params.get("from")} 至 {params.get("to")} ·{" "}
                  {params.get("project") || "全部项目"} ·{" "}
                  {params.get("category") || params.get("rating") || view}
                </small>
                <Button size="sm" onClick={() => setParams({ view: "全部" })}>
                  清除筛选
                </Button>
              </div>
            </Panel>
          )}
          {tab !== "actions" ? (
            <Panel>
              <div className="record-list-tools feedback-list-tools">
                <SearchInput
                  value={query}
                  onChange={(value) => update("q", value)}
                  placeholder="搜索学员姓名或 ID、老师、反馈或跟进内容"
                />
                <Field label="反馈状态">
                  <OptionalSelect
                    label="反馈状态"
                    value={view === "全部" ? "" : view}
                    onChange={(value) => {
                      listPage0.setPage(1);
                      update("view", value);
                    }}
                    options={["未完成", "已完成"]}
                    placeholder="全部反馈状态"
                  />
                </Field>
                <Field label="项目／渠道筛选">
                  <OptionalSelect
                    label="项目／渠道筛选"
                    value={params.get("project") || ""}
                    onChange={(value) => update("project", value)}
                    options={data.feedback.map(source)}
                    placeholder="全部项目／渠道"
                  />
                </Field>
                <Field label="发起来源筛选">
                  <Select
                    aria-label="发起来源筛选"
                    value={entryParam}
                    onValueChange={(value) => {
                      listPage0.setPage(1);
                      update("entry", value);
                    }}
                  >
                    <option value="">全部来源</option>
                    <option value="cs">CS 发起</option>
                    <option value="classin">ClassIn 评价</option>
                  </Select>
                </Field>
                <Field label="反馈等级筛选">
                  <Select
                    multiple
                    checkboxOptions
                    aria-label="反馈等级筛选"
                    value={gradeFilterValue}
                    onValueChange={applyGradeSelection}
                  >
                    <option value="all">全部星级（1–5星）</option>
                    {feedbackGrades.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="评价分类筛选">
                  <OptionalSelect
                    label="评价分类筛选"
                    value={params.get("rating") || ""}
                    onChange={(value) => update("rating", value)}
                    options={["好评", "中评", "差评"]}
                    placeholder="全部评价"
                  />
                </Field>
                <Field label="客服处理进度筛选">
                  <OptionalSelect
                    label="客服处理进度筛选"
                    value={params.get("customer") || ""}
                    onChange={(value) => update("customer", value)}
                    options={customerProgresses}
                    placeholder="全部客服进度"
                  />
                </Field>
                <Field label="TM判定筛选">
                  <OptionalSelect
                    label="TM判定筛选"
                    value={params.get("tm") || ""}
                    onChange={(value) => update("tm", value)}
                    options={processingResults}
                    placeholder="全部 TM 判定"
                  />
                </Field>
                <div className="row">
                  <Button size="sm" onClick={() => setMore((value) => !value)}>
                    <SlidersHorizontal size={14} />
                    {more ? "收起筛选" : "更多筛选"}
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => setColumnsOpen((value) => !value)}
                  >
                    显示列
                  </Button>
                </div>
              </div>
              {more && (
                <div className="feedback-filters">
                  <Field label="起始日期">
                    <DatePicker
                      mode="date"
                      placeholder="起始日期"
                      value={params.get("from") || ""}
                      onValueChange={(nextValue) => update("from", nextValue)}
                    />
                  </Field>
                  <Field label="结束日期">
                    <DatePicker
                      mode="date"
                      placeholder="结束日期"
                      value={params.get("to") || ""}
                      onValueChange={(nextValue) => update("to", nextValue)}
                    />
                  </Field>

                  <Field label="教务筛选">
                    <OptionalSelect
                      label="教务筛选"
                      value={params.get("owner") || ""}
                      onChange={(value) => update("owner", value)}
                      options={data.feedback.map((item) => item.owner)}
                      placeholder="全部教务"
                    />
                  </Field>
                  <Field label="老师筛选">
                    <Select
                      value={params.get("teacher") || ""}
                      onValueChange={(value) => update("teacher", value)}
                      searchable
                    >
                      <option value="">全部老师</option>
                      {data.teachers.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="SO筛选">
                    <OptionalSelect
                      label="SO筛选"
                      value={params.get("so") || ""}
                      onChange={(value) => update("so", value)}
                      options={data.feedback.map(so)}
                      placeholder="全部 SO"
                    />
                  </Field>
                  <Field label="反馈阶段筛选">
                    <OptionalSelect
                      label="反馈阶段筛选"
                      value={params.get("stage") || ""}
                      onChange={(value) => update("stage", value)}
                      options={feedbackStages}
                      placeholder="全部阶段"
                    />
                  </Field>
                  <Field label="问题分类筛选">
                    <OptionalSelect
                      label="问题分类筛选"
                      value={params.get("category") || ""}
                      onChange={(value) => update("category", value)}
                      options={data.feedback.flatMap(feedbackCategories)}
                      placeholder="全部分类"
                    />
                  </Field>
                </div>
              )}
              {columnsOpen && (
                <div className="feedback-column-options">
                  {columnOptions.map((option) => (
                    <label key={option.id}>
                      <input
                        type="checkbox"
                        checked={columns.includes(option.id)}
                        onChange={(event) =>
                          setColumns((current) =>
                            event.target.checked
                              ? [...current, option.id]
                              : current.filter((value) => value !== option.id),
                          )
                        }
                      />
                      {option.label}
                    </label>
                  ))}
                </div>
              )}
              {activeFilters && !params.has("from") && (
                <div className="feedback-list-summary">
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => setParams({ view: "全部" })}
                  >
                    <X size={12} />
                    清除筛选
                  </Button>
                </div>
              )}
              <div className="table-wrap">
                <table className="feedback-records-table">
                  <thead>
                    <tr>
                      <th>反馈日期</th>
                      <th>学员</th>
                      <th>老师</th>
                      {columnOptions
                        .filter((column) => columns.includes(column.id))
                        .map((column) => (
                          <th key={column.id} className={column.id === "content" ? "feedback-content-cell" : undefined}>{column.label}</th>
                        ))}
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {listPage0.rows.map((item) => (
                      <tr
                        key={item.id}
                        className="ops-click-row"
                        onClick={() => navigate(`/feedback/${item.id}`)}
                      >
                        <td>{item.date}</td>
                        <td>
                          <strong>
                            {student(item.studentId)?.name || "—"}
                          </strong>
                        </td>
                        <td>{teacherLabel(item) || "—"}</td>
                        {columnOptions
                          .filter((column) => columns.includes(column.id))
                          .map((column) => {
                            const values: Record<string, ReactNode> = {
                              entrySource: (
                                <Badge
                                  tone={
                                    item.entrySource === "classin"
                                      ? "info"
                                      : "neutral"
                                  }
                                >
                                  {item.entrySource === "classin"
                                    ? "ClassIn 评价"
                                    : "CS 发起"}
                                </Badge>
                              ),
                              studentId: item.studentId,
                              source: source(item),
                              project: student(item.studentId)?.project,
                              channel: student(item.studentId)?.channel,
                              owner: item.owner,
                              so: so(item),
                              rating: (
                                <Badge
                                  tone={
                                    item.rating === "好评"
                                      ? "success"
                                      : item.rating === "差评"
                                        ? "danger"
                                        : "neutral"
                                  }
                                >
                                  {item.rating}
                                </Badge>
                              ),
                              category: feedbackCategories(item)
                                .map((path) => path.split(" / ").at(-1))
                                .join("、"),
                              content: item.content,
                              repeat: item.repeat ? "是" : "否",
                              stage: item.stage,
                              grade: item.grade,
                              customer: item.customerProgress && (
                                <Badge tone={tone(item.customerProgress)}>
                                  {item.customerProgress}
                                </Badge>
                              ),
                              customerResult: item.customerResult,
                              tm: item.tmResult,
                              tmDate: item.tmDate,
                            };
                            return (
                              <td key={column.id} className={column.id === "content" ? "feedback-content-cell" : undefined}>
                                {column.id === "content" ? (
                                  <FeedbackContentPreview content={item.content} />
                                ) : column.id === "category" ? (
                                  <span
                                    className="feedback-summary-text"
                                    title={feedbackCategories(item).join("、")}
                                  >
                                    {values[column.id] || "—"}
                                  </span>
                                ) : (
                                  values[column.id] || "—"
                                )}
                              </td>
                            );
                          })}
                        <td onClick={event => event.stopPropagation()}>
                          <div className="feedback-row-actions">
                          <Link
                            className="btn btn-ghost btn-xs"
                            to={`/feedback/${item.id}`}
                            onClick={(event) => event.stopPropagation()}
                            aria-label={`查看 ${student(item.studentId)?.name} 的反馈`}
                          >
                            查看处理
                          </Link>
                          {can("feedback.process") && <Button size="xs" variant="ghost" onClick={() => setQuickAction({id: item.id, action: "customer"})}>客服处理</Button>}
                          {can("feedback.verdict") && <Button size="xs" variant="ghost" onClick={() => setQuickAction({id: item.id, action: "tm"})}>TM 判定</Button>}
                          {(can("feedback.process") || can("feedback.verdict")) && <Button size="xs" variant="ghost" onClick={() => setQuickAction({id: item.id, action: "follow"})}>添加跟进</Button>}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ListPagination
                total={filtered.length}
                page={listPage0.page}
                onChange={listPage0.setPage}
              />
              {!filtered.length && (
                <EmptyState
                  title="没有符合条件的反馈"
                  description="可以清除筛选条件，或登记新的反馈。"
                />
              )}
            </Panel>
          ) : (
            <Panel
              title="处理记录"
              action={
                <Badge tone="warning">
                  {
                    data.actions.filter(
                      (action) =>
                        action.type === "扣款" && action.status === "待确认",
                    ).length
                  }{" "}
                  笔扣款待确认
                </Badge>
              }
            >
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>日期</th>
                      <th>老师</th>
                      <th>措施</th>
                      <th>说明</th>
                      <th>金额</th>
                      <th>状态</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.actions.map((action) => (
                      <tr key={action.id}>
                        <td>{action.date}</td>
                        <td>{teacher(action.teacherId)?.name}</td>
                        <td>{action.type}</td>
                        <td>{action.reason}</td>
                        <td>
                          {action.amount && can("field.pay_amount")
                            ? money(action.amount)
                            : "—"}
                        </td>
                        <td>
                          <Badge tone={tone(action.status)}>
                            {action.status}
                          </Badge>
                        </td>
                        <td>
                          {action.type === "扣款" &&
                          action.status === "待确认" &&
                          can("teacher_action.confirm") ? (
                            <div className="row">
                              <Button
                                size="xs"
                                disabled={confirmingActionId === action.id}
                                onClick={async () => {
                                  if (confirmingActionId === action.id) return;
                                  setConfirmingActionId(action.id);
                                  try {
                                    await run({
                                      type: "action.confirm",
                                      id: action.id,
                                      approve: true,
                                    });
                                  } finally {
                                    setConfirmingActionId(null);
                                  }
                                }}
                              >
                                确认计入薪资
                              </Button>
                              <Button
                                size="xs"
                                variant="ghost"
                                disabled={confirmingActionId === action.id}
                                onClick={async () => {
                                  if (confirmingActionId === action.id) return;
                                  setConfirmingActionId(action.id);
                                  try {
                                    await run({
                                      type: "action.confirm",
                                      id: action.id,
                                      approve: false,
                                    });
                                  } finally {
                                    setConfirmingActionId(null);
                                  }
                                }}
                              >
                                作废
                              </Button>
                            </div>
                          ) : action.feedbackId ? (
                            <Link to={`/feedback/${action.feedbackId}`}>
                              查看反馈
                            </Link>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!data.actions.length && <EmptyState title="暂无处理记录" />}
            </Panel>
          )}
        </>
      )}
      {quickRecord && quickAction && <Processing key={quickRecord.id} feedback={quickRecord} initialAction={quickAction.action} onClose={() => setQuickAction(null)} />}
      {editor && can("feedback.create") && (
        <FeedbackEditor
          key={`${editor}-${feedback?.id || "new"}`}
          record={editor === "edit" ? feedback : undefined}
          studentId={params.get("student") || ""}
          lessonId={params.get("lesson") || ""}
          onClose={closeEditor}
          onSaved={closeEditor}
        />
      )}
      <Modal
        open={closeModalOpen && Boolean(feedback) && feedback!.status !== "已完成"}
        onClose={() => setCloseModalOpen(false)}
        title="确认结单"
        width={480}
        footer={
          <>
            <Button disabled={closingFeedback} onClick={() => setCloseModalOpen(false)}>取消</Button>
            <Button
              variant="primary"
              disabled={closingFeedback}
              onClick={async () => {
                if (!feedback || closingFeedback) return;
                setClosingFeedback(true);
                try {
                  await run(
                    {
                      type: "feedback.customer",
                      id: feedback.id,
                      progress: "已完成",
                      result: feedback.customerResult || "处理成功",
                      note:
                        closeNote.trim() ||
                        feedback.processNote ||
                        "已与学员确认无异议，手动结单",
                    },
                    () => setCloseModalOpen(false),
                  );
                } finally {
                  setClosingFeedback(false);
                }
              }}
            >
              {closingFeedback ? "结单中…" : "确认结单"}
            </Button>
          </>
        }
      >
        <div className="stack">
          <p className="muted" style={{ margin: 0 }}>
            请确认已与学员沟通且学员对处理方案无异议，确认后将结束本条反馈处理。
          </p>
          <Field label="结单说明（选填）">
            <textarea
              rows={3}
              value={closeNote}
              onChange={(event) => setCloseNote(event.target.value)}
              placeholder="例如：已与学员沟通确认方案，无异议"
            />
          </Field>
        </div>
      </Modal>
      <Modal
        open={!!preview}
        onClose={() => setPreview(null)}
        title="截图预览"
        width={850}
      >
        {preview && (
          <img
            className="feedback-preview-image"
            src={preview}
            alt="反馈截图预览"
          />
        )}
      </Modal>
    </div>
  );
}
