import MaterialPicker from "../../components/MaterialPicker";
import {
  teacherOffboardPreview,
  canNotifyOffboardStudent,
  getLeaveCancelBounds,
  isEffectiveLeave,
  isUnstartedBooking,
  operationsNow,
  overlapsLeave,
  publicTeacherTags,
  type Leave,
  type Lesson,
} from "@crazytalk/shared";
import { LeaveReviewModal } from "../../components/LeaveReviewModal";
import { CancelLeaveModal } from "../../components/CancelLeaveModal";
import ProfileCard from "../../components/ProfileCard";
import {
  teacherProfileCard,
  type ProfileCardContent,
} from "../../../../../packages/shared/src/profileCards";
import TeacherTagPicker, {
  TeacherTags,
} from "../../components/TeacherTagPicker";
import { organizationView } from "@crazytalk/shared";
import ListPagination, { useListPage } from "../../components/ListPagination";
import TeacherAttendance from "../../components/TeacherAttendance";
import TeacherFeedback from "../../components/TeacherFeedback";
import TeacherSchedule from "../../components/TeacherSchedule";
import { DatePicker, TimePicker } from "@crazytalk/ui";
import DataTransferButton from "../../components/DataTransferButton";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  Upload,
  Check,
  SlidersHorizontal,
  ArrowLeft,
  ArrowRight,
  Plus,
  X,
  AlertTriangle,
  Download,
} from "lucide-react";
import ClassInLinkForm from "../../components/ClassInLinkForm";
import TeacherPortalAccountCard from "../../components/TeacherPortalAccountCard";
import {
  isDemoTeacherMedia,
  removeDemoTeacherMedia,
  storeDemoTeacherMedia,
  useTeacherMediaSource,
} from "../../lib/demoTeacherMedia";
import {
  businessHeaders,
  businessMode,
  businessRequest,
  useDemo,
} from "@crazytalk/shared/react";
import {
  DEMO_TODAY,
  configureBusinessClock,
  addDays,
  formatBeijingDateTime,
  getStateIndexes,
  findTeacherAvailabilityChangeConflicts,
  suggestConflictFreeEffectiveDate,
  availabilitySummary,
  pruneSlotLocksAfterAvailabilityChange,
  schedulingNow,
  summarizeTeacherSlotLocks,
  type Teacher,
} from "@crazytalk/shared";
import TeacherSlotLockPanel from "../../components/TeacherSlotLockPanel";
import {
  Select,
  WeeklyAvailabilityEditor,
  availabilityInputError,
  type AvailabilityValue,
  Avatar,
  defaultAvatarSource,
  Badge,
  Button,
  EmptyState,
  Field,
  Modal,
  PageHeader,
  Panel,
  SearchInput,
  StatCard,
  Tabs,
  Tooltip,
  useToast,
} from "@crazytalk/ui";
import { exportCsv, tone, useBusinessAction } from "./common";
import {
  TeacherCommunicationsPanel,
  TrainingKitManagerPanel,
} from "../../components/TeacherContentManager";
import "./operations.css";
function normalizeLeaveClock(value: string, fallback: string): string {
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  if (/^\d{2}:\d{2}:\d{2}$/.test(trimmed)) return trimmed;
  if (/^\d{2}:\d{2}$/.test(trimmed)) return `${trimmed}:00`;
  return fallback;
}
const defaultPhotos = [1, 2, 3, 4].map(
  (number) => `/avatars/avatar-${number}.webp`,
);
const teacherMedia = {
  photos: {
    types: ["image/png", "image/jpeg", "image/webp"],
    maxBytes: 10 * 1024 * 1024,
    error: "请选择 PNG、JPG 或 WebP 图片",
    sizeError: "请选择 10 MB 以内的 PNG、JPG 或 WebP 图片",
  },
  introVideo: {
    types: ["video/mp4", "video/webm"],
    maxBytes: 200 * 1024 * 1024,
    error: "请选择 MP4 或 WebM 视频",
    sizeError: "请选择 200 MB 以内的 MP4 或 WebM 视频",
  },
};
async function uploadRawFile(file: File): Promise<string> {
  const res = await fetch("/api/files/raw", {
    method: "POST",
    credentials: "same-origin",
    headers: {
      ...businessHeaders(),
      "Content-Type": file.type || "application/octet-stream",
    },
    body: file,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(text || "文件上传失败");
  }
  const body = (await res.json()) as { url?: string };
  if (!body?.url) throw new Error("文件上传未返回地址");
  return body.url;
}
const teacherMediaSources = (teacher?: Teacher | null) => [
  ...(teacher?.photos ?? []),
  teacher?.introVideo ?? "",
];
const isUploadedVideo = (source = "") =>
  /^(?:data:video\/|blob:|\/api\/files\/)/.test(source) ||
  isDemoTeacherMedia(source);

function TeacherMediaPreview({
  source,
  alt,
  width,
}: {
  source: string;
  alt?: string;
  width?: number;
}) {
  const url = useTeacherMediaSource(source);
  if (!url) return null;
  return alt ? (
    <img src={url} alt={alt} width={width} />
  ) : (
    <video
      src={url}
      aria-label="介绍视频预览"
      width={width}
      controls
      preload="metadata"
    />
  );
}
function TeacherVideoDownloadButton({
  source,
  teacherName,
}: {
  source: string;
  teacherName: string;
}) {
  const url = useTeacherMediaSource(source);
  if (!url) return null;
  const resolvedUrl = url;
  async function handleDownload() {
    const filename = `${teacherName || "老师"}_介绍视频`;
    if (/^(?:data:|blob:|\/)/.test(resolvedUrl)) {
      const link = document.createElement("a");
      link.href = resolvedUrl;
      link.download = filename;
      link.click();
      return;
    }
    try {
      const response = await fetch(resolvedUrl);
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = filename;
      link.click();
      URL.revokeObjectURL(objectUrl);
    } catch {
      window.open(resolvedUrl, "_blank", "noopener,noreferrer");
    }
  }
  return (
    <Button size="sm" variant="ghost" onClick={() => void handleDownload()}>
      <Download size={14} />
      下载视频
    </Button>
  );
}
const trainingStatuses = ["未登记", "未完成", "已完成", "不适用"] as const;
const trainingFields = [
  { key: "newTutorTraining", label: "New Tutor Training" },
  { key: "rcTraining", label: "RC" },
  { key: "titTraining", label: "TIT" },
] as const;
function TeacherPhoto({
  teacher,
  size = 36,
}: {
  teacher: Teacher;
  size?: number;
}) {
  return teacher.photo ? (
    <img
      src={teacher.photo}
      alt={`${teacher.name}的头像`}
      style={{
        width: size,
        height: size,
        objectFit: "cover",
        borderRadius: "50%",
      }}
    />
  ) : (
    <Avatar name={teacher.name} size={size} />
  );
}
export default function Teachers() {
  const { data: allData, can, act, roleId, accountId, preview: rolePreview } = useDemo();
  const run = useBusinessAction();
  const toast = useToast();
  const navigate = useNavigate();
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const data = organizationView(allData, params);
  const indexes = getStateIndexes(data);
  const legacyView = params.get("view") || "";
  const status =
    params.get("status") ??
    (legacyView === "可排课"
      ? "在职"
      : ["在职", "待离职", "已离职"].includes(legacyView)
        ? legacyView
        : "");
  const training =
    params.get("training") ??
    (legacyView === "可排课" && data.rules.trainingRequired ? "completed" : "");
  const requestedTab = params.get("tab");
  const tab =
    [
      "availability",
      "schedule",
      "students",
      "attendance",
      "feedback",
      "training",
    ].find((value) => value === requestedTab) || "availability";
  const availabilitySubtab = params.get("subtab") === "locks" ? "locks" : "hours";
  const lockFilter = params.get("locks") === "only";
  const q = params.get("q") || "";
  const [listTab, setListTab] = useState<"list" | "comms" | "training">("list");
  const teacher = id ? indexes.teachersById.get(id) : undefined;
  const photoInputRef = useRef<HTMLInputElement>(null);
  const displayPhotosInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const draftMedia = useRef(new Map<string, File>());
  const [photoError, setPhotoError] = useState("");
  const [photoLoading, setPhotoLoading] = useState(false);
  const [mediaError, setMediaError] = useState("");
  const [mediaLoading, setMediaLoading] = useState(false);
  const [leaveSaving, setLeaveSaving] = useState(false);
  const tabsSectionRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!id || !requestedTab) return;
    const raf = window.requestAnimationFrame(() => {
      if (typeof tabsSectionRef.current?.scrollIntoView === "function") {
        tabsSectionRef.current.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [id, requestedTab, availabilitySubtab]);
  const [classInOpen,setClassInOpen]=useState(false);
  const [trainingOnly, setTrainingOnly] = useState(false);
  const [card, setCard] = useState<ProfileCardContent | null>(null);
  const [edit, setEdit] = useState<Teacher | null>(null);
  const editId = edit?.id;
  const editPayMode = params.get("edit") === "payMode";
  const canEditTeacher = can("teacher.edit");
  useEffect(() => {
    if (!editPayMode || !canEditTeacher || !teacher || editId === teacher.id)
      return;
    setTrainingOnly(false);
    setEdit({
      ...teacher,
      photo: teacher.photo || defaultAvatarSource(teacher.name),
    });
  }, [editPayMode, canEditTeacher, teacher, editId]);
  function closeTeacherEditor() {
    setEdit(null);
    setTrainingOnly(false);
    if (editPayMode) {
      const next = new URLSearchParams(params);
      next.delete("edit");
      setParams(next, { replace: true });
    }
  }
  useEffect(() => {
    setPhotoError("");
    setMediaError("");
  }, [editId]);
  const photos = edit?.photos;
  const introVideo = edit?.introVideo;
  useEffect(() => {
    for (const url of draftMedia.current.keys()) {
      if (url === introVideo || photos?.includes(url)) continue;
      URL.revokeObjectURL(url);
      draftMedia.current.delete(url);
    }
  }, [photos, introVideo]);
  useEffect(() => {
    const files = draftMedia.current;
    return () => {
      for (const url of files.keys()) URL.revokeObjectURL(url);
      files.clear();
    };
  }, []);

  async function readTeacherMedia(
    event: ChangeEvent<HTMLInputElement>,
    kind: keyof typeof teacherMedia,
  ) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!files.length) return;
    const { types, maxBytes, error, sizeError } = teacherMedia[kind];
    if (files.some((file) => !types.includes(file.type))) {
      setMediaError(error);
      return;
    }
    if (businessMode() && files.some((file) => file.size > maxBytes)) {
      setMediaError(sizeError);
      return;
    }
    setMediaError("");
    setMediaLoading(true);
    try {
      const media = businessMode()
        ? await Promise.all(files.map((file) => uploadRawFile(file)))
        : files.map((file) => {
            const url = URL.createObjectURL(file);
            draftMedia.current.set(url, file);
            return url;
          });
      setEdit((current) => {
        if (!current || current.id !== editId) return current;
        return kind === "photos"
          ? { ...current, photos: [...(current.photos ?? []), ...media] }
          : { ...current, introVideo: media[0] };
      });
    } catch {
      setMediaError(
        kind === "photos"
          ? "展示照片读取失败，请重新选择"
          : "介绍视频读取失败，请重新选择",
      );
    } finally {
      setMediaLoading(false);
    }
  }
  const certificateOptions = ["TEFL", "TESOL", "CELTA"];
  const certificates = [
    ...new Set(
      (edit?.certificates || "")
        .split(/[、,，;；\n]/)
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  ];
  const otherCertificates = certificates.filter(
    (value) => !certificateOptions.includes(value.toUpperCase()),
  );
  function toggleCertificate(option: string, checked: boolean) {
    if (!edit) return;
    const remaining = certificates.filter((value) =>
      option === "其他"
        ? certificateOptions.includes(value.toUpperCase())
        : value.toUpperCase() !== option,
    );
    setEdit({
      ...edit,
      certificates: (checked ? [...remaining, option] : remaining).join("、"),
    });
  }

  const [leave, setLeave] = useState(false);
  const [leaveMode, setLeaveMode] = useState<"time_range" | "lessons">("time_range");
  const [leaveStartTime, setLeaveStartTime] = useState("00:00:00");
  const [leaveEndTime, setLeaveEndTime] = useState("23:59:59");
  const [leaveLessonIds, setLeaveLessonIds] = useState<string[]>([]);
  const [waiveCancelPenalty, setWaiveCancelPenalty] = useState(false);
  const [reviewingLeave, setReviewingLeave] = useState<Leave | null>(null);
  const [cancellingLeave, setCancellingLeave] = useState<Leave | null>(null);
  const [offboard, setOffboard] = useState(false);
  const [payrollEndDate, setPayrollEndDate] = useState(DEMO_TODAY);
  const [offboardBusy, setOffboardBusy] = useState(false);
  const offboardSubmitting = useRef(false);
  const [remoteOffboardPreview, setRemoteOffboardPreview] = useState<ReturnType<typeof teacherOffboardPreview> | null>(null);
  const [editOffboardOpen, setEditOffboardOpen] = useState(false);
  const [editEffectiveDate, setEditEffectiveDate] = useState(DEMO_TODAY);
  const [editOffboardReason, setEditOffboardReason] = useState("");
  const [editOffboardBusy, setEditOffboardBusy] = useState(false);
  const [cancelOffboardOpen, setCancelOffboardOpen] = useState(false);
  const [cancelOffboardReason, setCancelOffboardReason] = useState("");
  const [cancelOffboardBusy, setCancelOffboardBusy] = useState(false);
  const [noticeBusyId, setNoticeBusyId] = useState<string | null>(null);
  const [start, setStart] = useState(addDays(DEMO_TODAY, 1));
  const [end, setEnd] = useState(addDays(DEMO_TODAY, 7));
  const [reason, setReason] = useState("");

  const [columnsOpen, setColumnsOpen] = useState(false);
  const [columnVisibility, setColumnVisibility] = useState<
    Record<string, boolean>
  >({});
  const columns = [
    {
      key: "name",
      label: "老师",
      defaultVisible: true,
      render: (t: Teacher) => (
        <div className="row gap-12">
          <TeacherPhoto teacher={t} />
          <div><strong>{t.name}</strong><small className="muted" style={{display:"block"}}>{t.teacherNumber}</small></div>
        </div>
      ),
    },
    {
      key: "so",
      label: "SO",
      defaultVisible: true,
      render: (t: Teacher) => t.so || "—",
    },
    {
      key: "payMode",
      label: "计薪方式",
      defaultVisible: true,
      render: (t: Teacher) => (
        <Badge
          tone={
            t.payMode === "OP"
              ? "info"
              : t.payMode === "NP"
                ? "neutral"
                : "warning"
          }
        >
          {t.payMode || "未设置"}
        </Badge>
      ),
    },
    {
      key: "team",
      label: "所属队伍",
      defaultVisible: true,
      render: (t: Teacher) => t.team || <span className="muted">待分配</span>,
    },
    {
      key: "accent",
      label: "口音等级",
      defaultVisible: true,
      render: (t: Teacher) => t.accent || "—",
    },
    {
      key: "level",
      label: "导师等级",
      defaultVisible: true,
      render: (t: Teacher) => t.level || "—",
    },
    {
      key: "categories",
      label: "可教类别",
      defaultVisible: true,
      render: (t: Teacher) => t.categories.join("、") || "—",
    },
    {
      key: "availability",
      label: "可授课时间",
      defaultVisible: true,
      render: (t: Teacher) => {
        const summary = availabilitySummary(t);
        const segments = summary.split("；");
        const lockSum = summarizeTeacherSlotLocks(
          data.teacherSlotLocks,
          t.id,
          DEMO_TODAY,
          schedulingNow(),
        );
        return (
          <div className="stack-xs">
            <Tooltip
              title="可授课时间"
              disabled={!t.availability.length}
              content={
                <div className="teacher-availability-tooltip-list">
                  {segments.map((segment, index) => (
                    <div
                      key={`${index}-${segment}`}
                      className="teacher-availability-tooltip-item"
                    >
                      {segment}
                    </div>
                  ))}
                </div>
              }
            >
              <span className="teacher-availability-summary">{summary}</span>
            </Tooltip>
            {lockSum.hasAny && (
              <div className="row wrap">
                {lockSum.lockedCount > 0 && (
                  <Badge tone="warning">已锁 {lockSum.lockedCount}</Badge>
                )}
                {lockSum.assignedCount > 0 && (
                  <Badge tone="info">已分配 {lockSum.assignedCount}</Badge>
                )}
              </div>
            )}
          </div>
        );
      },
    },
    {
      key: "needConfirm",
      label: "排课确认要求",
      defaultVisible: true,
      render: (t: Teacher) => (t.needConfirm ? "排课前需确认" : "常规开放"),
    },
    {
      key: "status",
      label: "在职状态",
      defaultVisible: true,
      render: (t: Teacher) => <Badge tone={tone(t.status)}>{t.status}</Badge>,
    },
    {
      key: "trained",
      label: "培训状态",
      defaultVisible: true,
      render: (t: Teacher) => (
        <Badge tone={t.trained ? "success" : "warning"}>
          {t.trained ? "已完成" : "未完成"}
        </Badge>
      ),
    },
    {
      key: "startDate",
      label: "开课日期",
      defaultVisible: false,
      render: (t: Teacher) => t.startDate || "—",
    },
    {
      key: "phone",
      label: "联系手机",
      defaultVisible: false,
      render: (t: Teacher) =>
        t.phone ? `${t.phone.slice(0, 3)}****${t.phone.slice(-4)}` : "—",
    },
    {
      key: "tags",
      label: "老师标签",
      defaultVisible: false,
      render: (t: Teacher) => (
        <TeacherTags catalog={data.catalog} values={t.tags} />
      ),
    },
    {
      key: "teachingPhilosophy",
      label: "教师寄语与教学特色",
      defaultVisible: false,
      render: (t: Teacher) => t.teachingPhilosophy || "—",
    },
    {
      key: "availabilityNote",
      label: "时间说明",
      defaultVisible: false,
      render: (t: Teacher) => t.availabilityNote || "—",
    },
    {
      key: "feedback",
      label: "近7天差评",
      defaultVisible: false,
      render: (t: Teacher) =>
        `${(indexes.feedbackByTeacherId.get(t.id) ?? []).filter((f) => f.rating === "差评" && f.date >= addDays(DEMO_TODAY, -6) && f.date <= DEMO_TODAY).length} 条`,
    },
    {
      key: "portalAccount",
      label: "老师端账号",
      defaultVisible: false,
      render: (t: Teacher) => {
        const portalAccount = portalAccountByTeacherId.get(t.id);
        return (
          <Badge
            tone={
              !portalAccount ? "neutral" : portalAccount.enabled ? "success" : "warning"
            }
          >
            {!portalAccount ? "未开通" : portalAccount.enabled ? "已启用" : "已停用"}
          </Badge>
        );
      },
    },
  ];
  const portalAccountByTeacherId = new Map<string, (typeof allData.accounts)[number]>();
  for (const account of allData.accounts) {
    if (account.teacherId) portalAccountByTeacherId.set(account.teacherId, account);
  }
  const visibleColumns = columns.filter(
    (column) => columnVisibility[column.key] ?? column.defaultVisible,
  );
  const [so, setSo] = useState("全部 SO");
  const [teamFilter, setTeamFilter] = useState("");
  const [availabilityDraft, setAvailabilityDraft] =
    useState<AvailabilityValue | null>(null);
  const [scheduleEffectiveDate, setScheduleEffectiveDate] = useState("");
  const [availabilityConflictBlock, setAvailabilityConflictBlock] = useState<{
    mode: "save" | "clear_pending";
    source: "availability_tab" | "edit_modal";
    conflicts: Lesson[];
    suggestedDate: string | null;
  } | null>(null);
  const update = (key: string, value: string) => {
    const p = new URLSearchParams(params);
    p.set(key, value);
    setParams(p);
  };
  const teacherFeedback = id ? (indexes.feedbackByTeacherId.get(id) ?? []) : [];
  const unstartedByStudent = new Map<string, number>();
  for (const lesson of id ? (indexes.lessonsByTeacherId.get(id) ?? []) : []) {
    if (isUnstartedBooking(lesson)) {
      unstartedByStudent.set(
        lesson.studentId,
        (unstartedByStudent.get(lesson.studentId) ?? 0) + 1,
      );
    }
  }
  const noticeStudentIds = new Set(
    (teacher?.offboarding?.studentNotices ?? []).map((n) => n.studentId),
  );
  const teacherStudents = data.students
    .filter(
      (s) =>
        s.teacherId === id ||
        unstartedByStudent.has(s.id) ||
        noticeStudentIds.has(s.id),
    )
    .sort((a, b) => {
      const aNotice = teacher?.offboarding?.studentNotices.find(
        (n) => n.studentId === a.id,
      );
      const bNotice = teacher?.offboarding?.studentNotices.find(
        (n) => n.studentId === b.id,
      );
      const aPending = aNotice && !aNotice.notified ? 1 : 0;
      const bPending = bNotice && !bNotice.notified ? 1 : 0;
      if (aPending !== bPending) return bPending - aPending;
      return (
        (unstartedByStudent.get(b.id) ?? 0) - (unstartedByStudent.get(a.id) ?? 0)
      );
    });
  const currentAccount = accountId
    ? allData.accounts.find((a) => a.id === accountId)
    : undefined;
  const canNotifyStudent = (student: (typeof data.students)[number]) => {
    if (rolePreview) return false;
    if (currentAccount) {
      return canNotifyOffboardStudent(allData, currentAccount, student);
    }
    return roleId === "admin" && !accountId;
  };
  const upcoming = (id ? (indexes.lessonsByTeacherId.get(id) ?? []) : []).filter(
    (l) => l.date >= DEMO_TODAY && l.status === "未开始",
  );
  const localOffboardPreview = teacherOffboardPreview(allData, id || "");
  const offboardPreview =
    businessMode() && remoteOffboardPreview
      ? remoteOffboardPreview
      : localOffboardPreview;
  useEffect(() => {
    if (!offboard || !id || !businessMode()) {
      setRemoteOffboardPreview(null);
      return;
    }
    let cancelled = false;
    void businessRequest(
      `/teachers/${encodeURIComponent(id)}/offboard-preview`,
    )
      .then((res) => {
        if (!cancelled)
          setRemoteOffboardPreview(
            res as ReturnType<typeof teacherOffboardPreview>,
          );
      })
      .catch(() => {
        if (!cancelled) setRemoteOffboardPreview(null);
      });
    return () => {
      cancelled = true;
    };
  }, [offboard, id]);
  const leaveStartBound = start
    ? `${start}T${normalizeLeaveClock(leaveStartTime, "00:00:00")}`
    : "";
  const leaveEndBound = end
    ? `${end}T${normalizeLeaveClock(leaveEndTime, "23:59:59")}`
    : "";
  const affected =
    leaveMode === "lessons"
      ? upcoming.filter((l) => leaveLessonIds.includes(l.id))
      : upcoming.filter((l) =>
          overlapsLeave(l.date, l.time, l.duration, leaveStartBound, leaveEndBound),
        );
  const channelFilter = params.get("channel") || "";
  const projectFilter = params.get("project") || "";
  const channelOptions = useMemo(
    () => [
      ...new Set([
        ...data.catalog.filter((c) => c.type === "渠道" && c.enabled).map((c) => c.name),
        ...data.students.map((s) => s.channel).filter(Boolean),
      ]),
    ],
    [data.catalog, data.students],
  );
  const projectOptions = useMemo(() => {
    const channelEntry = channelFilter
      ? data.catalog.find((c) => c.type === "渠道" && c.name === channelFilter)
      : undefined;
    return [
      ...new Set([
        ...data.catalog
          .filter(
            (p) =>
              p.type === "项目" &&
              p.enabled &&
              (!channelEntry || p.channelIds?.includes(channelEntry.id)),
          )
          .map((p) => p.name),
        ...data.students
          .filter((s) => !channelFilter || s.channel === channelFilter)
          .map((s) => s.project)
          .filter(Boolean),
      ]),
    ];
  }, [channelFilter, data.catalog, data.students]);
  const channelProjectTeacherIds = useMemo(() => {
    if (!channelFilter && !projectFilter) return null;
    const matchedTeacherIds = new Set<string>();
    for (const s of data.students) {
      if (channelFilter && s.channel !== channelFilter) continue;
      if (projectFilter && s.project !== projectFilter) continue;
      if (s.teacherId) matchedTeacherIds.add(s.teacherId);
      for (const l of indexes.lessonsByStudentId.get(s.id) ?? []) {
        if (l.teacherId && l.status !== "已取消") {
          matchedTeacherIds.add(l.teacherId);
        }
      }
    }
    return matchedTeacherIds;
  }, [channelFilter, projectFilter, data.students, indexes.lessonsByStudentId]);
  const filtered = data.teachers.filter(
    (t) =>
      (!channelProjectTeacherIds || channelProjectTeacherIds.has(t.id)) &&
      (!status || t.status === status) &&
      (!training || (training === "completed" ? t.trained : !t.trained)) &&
      (so === "全部 SO" || t.so === so) &&
      (!teamFilter || (teamFilter === "__unassigned__" ? !t.team : t.team === teamFilter)) &&
      (!lockFilter ||
        summarizeTeacherSlotLocks(
          data.teacherSlotLocks,
          t.id,
          DEMO_TODAY,
          schedulingNow(),
        ).hasAny) &&
      `${t.name} ${t.teacherNumber} ${t.so}`.toLowerCase().includes(q.toLowerCase()),
  );
  const listPage = useListPage(filtered);
  useEffect(() => {
    setAvailabilityDraft(null);
    setScheduleEffectiveDate("");
    setAvailabilityConflictBlock(null);
  }, [id]);
  const newTeacher = (): Teacher => ({
    id: `t${Date.now()}`,
    name: "",
    photo: defaultPhotos[0],
    so: data.catalog.find((c) => c.type === "SO" && c.enabled)?.name || "",
    accent: "B+",
    level: "T1",
    categories: ["少儿"],
    status: "在职",
    trained: false,
    needConfirm: false,
    phone: "",
    teachingPhilosophy: "",
    rate: 180,
    availability: [],
    availabilityFrom: "",
    availabilityNote: "",
    availabilitySource: "entered",
    tags: [],
  });
  const availabilityValue: AvailabilityValue = availabilityDraft ||
    teacher || { availability: [], availabilityFrom: "", availabilityNote: "" };
  function affectedLessons(
    candidate: Teacher,
    effectiveDate?: string,
    clearPending = false,
  ): Lesson[] {
    const current = indexes.teachersById.get(candidate.id);
    if (!current) return [];
    const referenceToday = businessMode() ? configureBusinessClock() : DEMO_TODAY;
    let simulated: Teacher;
    if (clearPending) {
      if (!current.pendingSchedule) return [];
      const next = { ...current };
      delete next.pendingSchedule;
      simulated = next;
    } else {
      const availabilityChanged =
        JSON.stringify(current.availability) !==
          JSON.stringify(candidate.availability) ||
        current.availabilityFrom !== candidate.availabilityFrom;
      if (!availabilityChanged && !effectiveDate) return [];
      simulated =
        effectiveDate && effectiveDate > referenceToday
          ? {
              ...current,
              pendingSchedule: { effectiveDate, slots: candidate.availability },
            }
          : candidate;
    }
    return findTeacherAvailabilityChangeConflicts(
      indexes.lessonsByTeacherId.get(candidate.id) ?? [],
      current,
      simulated,
      referenceToday,
    );
  }
  const availabilityCandidate: Teacher | null = teacher
    ? { ...teacher, ...availabilityValue, availabilitySource: "entered" }
    : null;
  const affectedByAvailability = availabilityCandidate
    ? affectedLessons(availabilityCandidate, scheduleEffectiveDate || undefined)
    : [];
  const conflictStudentCount = availabilityConflictBlock
    ? new Set(availabilityConflictBlock.conflicts.map((l) => l.studentId)).size
    : 0;
  async function persistTeacher(candidate: Teacher, effectiveDate?: string) {
    const onSaved = () => {
      setAvailabilityDraft(null);
      setScheduleEffectiveDate("");
      setAvailabilityConflictBlock(null);
      closeTeacherEditor();
    };
    const savePayload = {
      type: "teacher.save" as const,
      teacher: candidate,
      ...(effectiveDate ? { scheduleEffectiveDate: effectiveDate } : {}),
    };
    if (businessMode()) {
      await run(savePayload, onSaved);
      return;
    }
    const selected = [...draftMedia.current].filter(([url]) =>
      teacherMediaSources(candidate).includes(url),
    );
    let refs: string[] = [];
    setMediaLoading(true);
    try {
      refs = selected.length
        ? await storeDemoTeacherMedia(selected.map(([, file]) => file))
        : [];
      const byUrl = new Map(selected.map(([url], index) => [url, refs[index]]));
      const teacher = {
        ...candidate,
        photos: candidate.photos?.map((source) => byUrl.get(source) ?? source),
        introVideo: candidate.introVideo
          ? (byUrl.get(candidate.introVideo) ?? candidate.introVideo)
          : candidate.introVideo,
      };
      const previousMedia = teacherMediaSources(
        data.teachers.find((item) => item.id === teacher.id),
      );
      const remainingMedia = teacherMediaSources(teacher);
      const saved = await run(
        {
          type: "teacher.save",
          teacher,
          ...(effectiveDate ? { scheduleEffectiveDate: effectiveDate } : {}),
        },
        onSaved,
      );
      const removed = saved
        ? previousMedia.filter(
            (source) =>
              isDemoTeacherMedia(source) && !remainingMedia.includes(source),
          )
        : refs;
      void removeDemoTeacherMedia(removed).catch(() => {});
    } catch {
      setMediaError("无法保存媒体文件，请检查浏览器存储空间后重试");
    } finally {
      setMediaLoading(false);
    }
  }
  function saveTeacher(
    candidate: Teacher,
    effectiveDate?: string,
    source: "availability_tab" | "edit_modal" = "edit_modal",
  ) {
    const conflicts = affectedLessons(candidate, effectiveDate);
    if (conflicts.length > 0) {
      const current = indexes.teachersById.get(candidate.id);
      const referenceToday = businessMode() ? configureBusinessClock() : DEMO_TODAY;
      const suggestedDate = current
        ? suggestConflictFreeEffectiveDate(
            indexes.lessonsByTeacherId.get(candidate.id) ?? [],
            current,
            candidate.availability,
            conflicts,
            referenceToday,
          )
        : null;
      setAvailabilityConflictBlock({
        mode: "save",
        source,
        conflicts,
        suggestedDate,
      });
      return;
    }
    void persistTeacher(candidate, effectiveDate);
  }
  function saveAvailability() {
    if (availabilityCandidate)
      saveTeacher(
        availabilityCandidate,
        scheduleEffectiveDate || undefined,
        "availability_tab",
      );
  }
  function clearPendingScheduleWithValidation() {
    if (!teacher) return;
    const conflicts = affectedLessons(teacher, undefined, true);
    if (conflicts.length > 0) {
      setAvailabilityConflictBlock({
        mode: "clear_pending",
        source: "availability_tab",
        conflicts,
        suggestedDate: null,
      });
      return;
    }
    void run({
      type: "teacher.save",
      teacher,
      clearPendingSchedule: true,
    });
  }
  return (
    <div className="stack">
      {teacher ? (
        <>
          <Link to="/teachers" className="row">
            <ArrowLeft size={16} />
            返回老师列表
          </Link>
          <Panel>
            <div className="row between teacher-profile-heading">
              <div className="row gap-16 teacher-profile-identity">
                <TeacherPhoto teacher={teacher} size={64} />
                <div>
                  <h1>
                    {teacher.name}{" "}
                    <Badge tone={tone(teacher.status)}>{teacher.status}</Badge>
                  </h1>
                </div>
              </div>
              <div className="row">
                <Button
                  variant="ghost"
                  onClick={() =>
                    setCard(
                      teacherProfileCard(
                        teacher,
                        publicTeacherTags(data.catalog, teacher.tags),
                      ),
                    )
                  }
                >
                  生成老师简介卡
                </Button>
                {can("teacher.leave") && teacher.status !== "已离职" && (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      const today = businessMode()
                        ? configureBusinessClock()
                        : DEMO_TODAY;
                      setStart(addDays(today, 1));
                      setEnd(addDays(today, 7));
                      setLeaveMode("time_range");
                      setLeaveStartTime("00:00:00");
                      setLeaveEndTime("23:59:59");
                      setLeaveLessonIds([]);
                      setWaiveCancelPenalty(false);
                      setReason("");
                      setLeave(true);
                    }}
                  >
                    请假 / 取消课
                  </Button>
                )}
                {can("teacher.offboard") && teacher.status === "在职" && (
                  <Button
                    variant="ghost"
                    className="teacher-offboard-action"
                    onClick={() => {
                      setReason("");
                      setPayrollEndDate(businessMode() ? configureBusinessClock() : DEMO_TODAY);
                      setOffboard(true);
                    }}
                  >
                    离职
                  </Button>
                )}
                {can("teacher.edit") && (
                  <Button
                    variant="primary"
                    onClick={() => setEdit({
                      ...teacher,
                      photo: teacher.photo || defaultAvatarSource(teacher.name),
                    })}
                  >
                    编辑资料
                  </Button>
                )}
              </div>
            </div>
            <section className="teacher-detail-section">
              <h3>基本信息</h3>
              <dl className="teacher-profile-grid" aria-label="基本信息">
                <div><dt>老师编号</dt><dd>{teacher.teacherNumber}</dd></div>
                <div>
                  <dt>联系手机</dt>
                  <dd>
                    {teacher.phone
                      ? `${teacher.phone.slice(0, 3)}****${teacher.phone.slice(-4)}`
                      : "未填写"}
                  </dd>
                </div>
                <div>
                  <dt>在职状态</dt>
                  <dd>{teacher.status}</dd>
                </div>
                <div>
                  <dt>SO</dt>
                  <dd>{teacher.so}</dd>
                </div>
                <div>
                  <dt>计薪方式</dt>
                  <dd>{teacher.payMode || "未设置"}</dd>
                </div>
                <div>
                  <dt>负责 TM</dt>
                  <dd>
                    {data.accounts.find((a) => a.id === teacher.tmAccountId)
                      ?.name || "待分配"}
                  </dd>
                </div>
                <div>
                  <dt>所属队伍</dt>
                  <dd>{teacher.team || "待分配"}</dd>
                </div>
                {(teacher.offboarding || teacher.payrollEndDate) && (
                  <div>
                    <dt>离职生效时间</dt>
                    <dd>
                      {teacher.offboarding?.effectiveDate || teacher.payrollEndDate}
                      （薪资结算截止）
                    </dd>
                  </div>
                )}
                {teacher.offboarding?.reason && (
                  <div>
                    <dt>离职原因</dt>
                    <dd>{teacher.offboarding.reason}</dd>
                  </div>
                )}
              </dl>
            </section>
            {teacher.status === "待离职" && teacher.offboarding && (() => {
              const ob = teacher.offboarding;
              const todayStr = businessMode() ? configureBusinessClock() : DEMO_TODAY;
              const totalCount = ob.totalNoticeCount ?? ob.studentNotices.length;
              const doneCount =
                ob.notifiedNoticeCount ??
                ob.studentNotices.filter((n) => n.notified).length;
              const overdue = ob.status === "pending_notice" && todayStr > ob.effectiveDate;
              return (
                <div
                  className={`notice${ob.status === "pending_notice" ? " notice-danger" : ""}`}
                  style={{ marginTop: 16 }}
                >
                  <AlertTriangle size={18} />
                  <div className="stack-xs" style={{ flex: 1 }}>
                    <strong>
                      {ob.status === "pending_notice"
                        ? `离职申请处理中 · 待教务通知学员（已通知 ${doneCount}/${totalCount} 位）`
                        : `离职申请已生效 · 待到期（将于 ${ob.effectiveDate} 结束后正式离职并停用账号）`}
                    </strong>
                    <span>
                      离职生效及薪资结算截止时间：{ob.effectiveDate}（含当天） · 原因：{ob.reason} · 该老师已停止参与排课。
                    </span>
                    {overdue && (
                      <span>
                        已超过原定离职生效时间（{ob.effectiveDate}），请督促相关教务在「学员」列表中尽快勾选「老师离职通知」，或调整离职生效时间。
                      </span>
                    )}
                    <div className="row wrap" style={{ marginTop: 8 }}>
                      {ob.status === "pending_notice" && (
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() => update("tab", "students")}
                        >
                          查看学员通知进度
                        </Button>
                      )}
                      {can("teacher.offboard") && (
                        <>
                          <Button
                            size="sm"
                            onClick={() => {
                              setEditEffectiveDate(ob.effectiveDate);
                              setEditOffboardReason(ob.reason);
                              setEditOffboardOpen(true);
                            }}
                          >
                            修改生效时间
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setCancelOffboardReason("");
                              setCancelOffboardOpen(true);
                            }}
                          >
                            撤销离职申请
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}
            <section className="teacher-detail-section">
              <h3>教学信息</h3>
              <dl className="teacher-profile-grid" aria-label="教学信息">
                <div>
                  <dt>能教的类别</dt>
                  <dd>{teacher.categories.join("、")}</dd>
                </div>
                <div>
                  <dt>口音等级</dt>
                  <dd>{teacher.accent || "未填写"}</dd>
                </div>
                <div>
                  <dt>导师等级</dt>
                  <dd>{teacher.level || "未填写"}</dd>
                </div>
                <div>
                  <dt>证书</dt>
                  <dd>{teacher.certificates || "未填写"}</dd>
                </div>
                <div className="teacher-profile-full">
                  <dt>可授教材</dt>
                  <dd className="row wrap material-badges">
                    {teacher.materialIds?.length
                      ? teacher.materialIds.map(id => (
                          <Badge key={id}>{data.catalog.find(c => c.id === id)?.name || "未找到教材"}</Badge>
                        ))
                      : "未登记"}
                  </dd>
                </div>
                <div className="teacher-profile-full"><dt>教育背景</dt><dd>{teacher.educationBackground || "未填写"}</dd></div>
                <div className="teacher-profile-full">
                  <dt>教学经验</dt>
                  <dd>{teacher.teachingExperience || "未填写"}</dd>
                </div>
                <div className="teacher-profile-full">
                  <dt>老师标签</dt>
                  <dd>
                    <TeacherTags catalog={data.catalog} values={teacher.tags} />
                  </dd>
                </div>
              </dl>
            </section>
            <section className="teacher-detail-section">
              <h3>对外介绍</h3>
              <dl className="teacher-profile-grid" aria-label="对外介绍">
                <div className="teacher-profile-full teacher-profile-long-label">
                  <dt>教师寄语与教学特色</dt>
                  <dd>{teacher.teachingPhilosophy || "未填写"}</dd>
                </div>
              </dl>
            </section>
            <div className="teacher-profile-media">
              {!!teacher.photos?.length && (
                <div className="stack">
                  <small className="muted">展示照片（仅内部查看）</small>
                  <div className="row wrap">
                    {teacher.photos.map((photo, i) => (
                      <TeacherMediaPreview
                        key={i}
                        width={120}
                        source={photo}
                        alt={teacher.name + " 展示照片 " + (i + 1)}
                      />
                    ))}
                  </div>
                </div>
              )}
              {teacher.introVideo && (
                <div className="stack">
                  <TeacherMediaPreview width={240} source={teacher.introVideo} />
                  <div>
                    <TeacherVideoDownloadButton source={teacher.introVideo} teacherName={teacher.name} />
                  </div>
                </div>
              )}
            </div>
            <section className="teacher-detail-section">
              <h3>内部备注</h3>
              <p style={{ whiteSpace: "pre-wrap" }}>{teacher.notes || "未填写"}</p>
            </section>
          </Panel>
          <Panel title="ClassIn 账号" action={can("teacher.edit") && <Button variant="primary" size="sm" onClick={()=>setClassInOpen(true)}>{teacher.classInUid ? "编辑关联" : "关联账号"}</Button>}>
            <dl className="profile-summary-fields"><div><dt>关联状态</dt><dd><Badge tone={teacher.classInUid ? "success" : "neutral"}>{teacher.classInUid ? "已关联" : "待绑定"}</Badge></dd></div><div><dt>注册账号</dt><dd>{teacher.classInAccount || "—"}</dd></div><div><dt>ClassIn UID</dt><dd>{teacher.classInUid || "—"}</dd></div></dl>
          </Panel>
          <TeacherPortalAccountCard
            teacher={teacher}
            account={allData.accounts.find((item) => item.teacherId === teacher.id)}
            canManage={can("teacher.account")}
          />
          {classInOpen && <Modal open width={480} title="关联 ClassIn 账号" onClose={()=>setClassInOpen(false)}>
            <ClassInLinkForm targetId={teacher.id} name={teacher.name} role="teacher" phone={teacher.classInAccount || teacher.phone} uid={teacher.classInUid} onSave={async(uid,account)=>{await act({type:"teacher.save",teacher:{...teacher,classInUid:uid,classInAccount:account || (uid===teacher.classInUid ? teacher.classInAccount : "")}});setClassInOpen(false);}}/>
          </Modal>}
          <div className="grid-4">
            <StatCard
              label="名下学员"
              value={teacherStudents.length}
              note="正在跟进的学员"
            />
            <StatCard
              label="接下来的课程"
              value={upcoming.length}
              note="已排课程"
            />
            <StatCard
              label="近期差评"
              value={teacherFeedback.filter((f) => f.rating === "差评").length}
              note="结合具体原因判断"
            />
            <StatCard
              label="培训状态"
              value={teacher.trained ? "已完成" : "未完成"}
              note="视频培训完成情况"
            />
          </div>
          <div ref={tabsSectionRef}>
          <Panel>
            <Tabs
              variant="underline"
              value={tab}
              onChange={(v) => update("tab", v)}
              items={[
                { value: "availability", label: "可上课时间" },
                { value: "schedule", label: "课表" },
                { value: "students", label: "学员" },
                { value: "attendance", label: "考勤" },
                { value: "feedback", label: "反馈" },
                { value: "training", label: "培训记录" },
              ]}
            />
            <div style={{ marginTop: 24 }}>
              {tab === "availability" ? (() => {
                const teacherLockSummary = summarizeTeacherSlotLocks(
                  data.teacherSlotLocks,
                  teacher.id,
                  DEMO_TODAY,
                  schedulingNow(),
                );
                const lockTabLabel = teacherLockSummary.hasAny
                  ? `锁课与解锁分配（已锁 ${teacherLockSummary.lockedCount} · 已分 ${teacherLockSummary.assignedCount}）`
                  : "锁课与解锁分配";
                const prunedLocksPreview =
                  availabilityDraft && availabilityCandidate
                    ? pruneSlotLocksAfterAvailabilityChange(
                        data.teacherSlotLocks ?? [],
                        scheduleEffectiveDate && scheduleEffectiveDate > DEMO_TODAY
                          ? {
                              ...teacher,
                              pendingSchedule: {
                                effectiveDate: scheduleEffectiveDate,
                                slots: availabilityCandidate.availability,
                              },
                            }
                          : availabilityCandidate,
                        scheduleEffectiveDate && scheduleEffectiveDate > DEMO_TODAY
                          ? scheduleEffectiveDate
                          : DEMO_TODAY,
                      ).prunedSlots
                    : [];
                return (
                <div className="stack teacher-availability-panel">
                  <div className="row between wrap">
                    <Tabs
                      value={availabilitySubtab}
                      onChange={(nextSub) => {
                        const next = new URLSearchParams(params);
                        if (nextSub === "locks") next.set("subtab", "locks");
                        else next.delete("subtab");
                        setParams(next);
                      }}
                      items={[
                        { value: "hours", label: "常规可用时间" },
                        { value: "locks", label: lockTabLabel },
                      ]}
                    />
                  </div>
                  {availabilitySubtab === "locks" ? (
                    <TeacherSlotLockPanel teacher={teacher} />
                  ) : (
                    <>
                  <dl className="teacher-profile-grid teacher-scheduling-summary" aria-label="排课信息">
                    <div>
                      <dt>开课日期</dt>
                      <dd>{teacher.startDate || "未填写"}</dd>
                    </div>
                    <div>
                      <dt>排课限制</dt>
                      <dd>
                        {teacher.needConfirm
                          ? "排课前需先与老师确认"
                          : "无额外限制"}
                      </dd>
                    </div>
                  </dl>
                  <WeeklyAvailabilityEditor
                    heading="每周常规可用时间"
                    key={teacher.id}
                    value={availabilityValue}
                    disabled={!can("availability.edit")}
                    legacy={teacher.availabilitySource === "legacy"}
                    onChange={setAvailabilityDraft}
                  />
                  {teacher.pendingSchedule && (
                    <div className="inset stack-sm">
                      <div className="row between wrap">
                        <strong>
                          待生效新课表（生效日期：{teacher.pendingSchedule.effectiveDate}）
                        </strong>
                        {can("availability.edit") && (
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={clearPendingScheduleWithValidation}
                          >
                            撤销待生效课表
                          </Button>
                        )}
                      </div>
                      <span style={{ whiteSpace: "pre-line" }}>
                        {availabilitySummary({
                          ...teacher,
                          availability: teacher.pendingSchedule.slots,
                        })}
                      </span>
                    </div>
                  )}
                  {availabilityDraft && affectedByAvailability.length > 0 && (
                    <div className="notice notice-danger">
                      <AlertTriangle size={18} />
                      <span>
                        调整后与 {affectedByAvailability.length}{" "}
                        节未开始课程冲突，保存前需先处理冲突课次或延后生效日期。
                      </span>
                    </div>
                  )}
                  {prunedLocksPreview.length > 0 && (
                    <div className="notice">
                      <AlertTriangle size={18} />
                      <span>
                        调整后的开放时间缩减，保存时将同步清理 {prunedLocksPreview.length}{" "}
                        处落出新开放范围的未来锁课/分配记录。
                      </span>
                    </div>
                  )}
                  {can("availability.edit") && (
                    <div className="form-grid">
                      <Field
                        label="课表生效日期（留空则今日起生效）"
                        hint="填写未来日期将存入待生效新课表，当前课表继续有效至生效日前一日。"
                      >
                        <DatePicker
                          placeholder="默认今日起生效"
                          mode="date"
                          value={scheduleEffectiveDate}
                          onValueChange={setScheduleEffectiveDate}
                        />
                      </Field>
                    </div>
                  )}
                  <div className="row wrap">
                    {can("availability.edit") && (
                      <Button
                        variant="primary"
                        disabled={
                          Boolean(availabilityInputError(availabilityValue)) ||
                          (!availabilityDraft &&
                            !scheduleEffectiveDate &&
                            teacher.availabilitySource !== "legacy")
                        }
                        onClick={saveAvailability}
                      >
                        保存可用时间
                      </Button>
                    )}
                  </div>
                  {!!teacher.payScheduleHistory?.length && (
                    <details className="inset">
                      <summary>
                        历史课表分段（{teacher.payScheduleHistory.length} 段）
                      </summary>
                      <div className="stack-xs" style={{ marginTop: 8 }}>
                        {teacher.payScheduleHistory.map((seg, index) => (
                          <div key={index}>
                            <strong>
                              {seg.from || "起始"} 至 {seg.until}（不含）
                            </strong>
                            ：
                            {availabilitySummary({
                              ...teacher,
                              availability: seg.slots,
                            })}
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
                    </>
                  )}
                </div>
                );
              })() : tab === "schedule" ? (
                <TeacherSchedule key={teacher.id} teacherId={teacher.id} />
              ) : tab === "students" ? (
                <div className="stack">
                  {teacher.offboarding &&
                    (teacher.offboarding.totalNoticeCount ??
                      teacher.offboarding.studentNotices.length) > 0 && (() => {
                      const ob = teacher.offboarding!;
                      const totalCount =
                        ob.totalNoticeCount ?? ob.studentNotices.length;
                      const doneCount =
                        ob.notifiedNoticeCount ??
                        ob.studentNotices.filter((n) => n.notified).length;
                      const hasMaskedOthers = ob.studentNotices.some(
                        (n) => !data.students.some((s) => s.id === n.studentId),
                      );
                      return (
                        <div className="notice">
                          <AlertTriangle size={18} />
                          <span>
                            离职生效时间：{ob.effectiveDate} · 「老师离职通知」进度：已通知{" "}
                            {doneCount} / {totalCount} 位有未结束课程的学员。
                            {hasMaskedOthers
                              ? "（含其他教务组学员待通知进度，仅对应负责教务/教务组长/管理员可操作）"
                              : ""}
                          </span>
                        </div>
                      );
                    })()}
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>学员</th>
                          <th>项目</th>
                          <th>负责教务</th>
                          <th>教材</th>
                          <th>未结束课程</th>
                          <th>剩余课时</th>
                          <th>状态</th>
                          {teacher.offboarding && <th>老师离职通知</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {teacherStudents.map((s) => {
                          const unstartedCount = unstartedByStudent.get(s.id) ?? 0;
                          const notice = teacher.offboarding?.studentNotices.find(
                            (n) => n.studentId === s.id,
                          );
                          const canCheckNotice =
                            Boolean(notice) &&
                            canNotifyStudent(s) &&
                            teacher.offboarding?.status === "pending_notice";
                          return (
                            <tr key={s.id}>
                              <td>
                                <Link to={`/students/${s.id}`}>{s.name}</Link>
                              </td>
                              <td>{s.project || "—"}</td>
                              <td>{s.owner || "—"}</td>
                              <td>{s.material || "—"}</td>
                              <td>
                                {unstartedCount > 0
                                  ? `${unstartedCount} 节`
                                  : notice
                                    ? `${notice.initialUnstartedLessons} 节`
                                    : "0 节"}
                              </td>
                              <td>{s.balance}</td>
                              <td>
                                <Badge tone="success">{s.status}</Badge>
                              </td>
                              {teacher.offboarding && (
                                <td>
                                  {notice ? (
                                    <label className="row gap-8">
                                      <input
                                        type="checkbox"
                                        aria-label={`老师离职通知 ${s.name}`}
                                        checked={notice.notified}
                                        disabled={
                                          !canCheckNotice || noticeBusyId === s.id
                                        }
                                        onChange={async (e) => {
                                          setNoticeBusyId(s.id);
                                          try {
                                            await run({
                                              type: "teacher.offboard.notifyStudent",
                                              teacherId: teacher.id,
                                              studentId: s.id,
                                              notified: e.target.checked,
                                            });
                                          } finally {
                                            setNoticeBusyId(null);
                                          }
                                        }}
                                      />
                                      <span>
                                        {notice.notified
                                          ? `已通知${notice.notifiedBy ? `（${notice.notifiedBy}）` : ""}`
                                          : "未通知"}
                                      </span>
                                    </label>
                                  ) : (
                                    <span className="muted">无需通知</span>
                                  )}
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {!teacherStudents.length && (
                      <EmptyState title="还没有名下学员" />
                    )}
                  </div>
                </div>
              ) : tab === "attendance" ? (
                <TeacherAttendance key={teacher.id} teacherId={teacher.id} />
              ) : tab === "feedback" ? (
                <TeacherFeedback key={teacher.id} teacherId={teacher.id} />
              ) : tab === "training" ? (
                <div className="stack">
                  <dl className="detail-pairs teacher-training-pairs">
                    <dt>培训状态（视频培训）</dt>
                    <dd>{teacher.trained ? "已完成" : "未完成"}</dd>
                    <dt>quiz 成绩</dt>
                    <dd>
                      {teacher.quizScore == null
                        ? "未登记"
                        : `${teacher.quizScore} 分`}
                    </dd>
                    {trainingFields.map((field) => (
                      <div key={field.key} style={{ display: "contents" }}>
                        <dt>{field.label}</dt>
                        <dd>{teacher[field.key] || "未登记"}</dd>
                      </div>
                    ))}
                    <dt>老师培训</dt>
                    <dd style={{ whiteSpace: "pre-wrap" }}>
                      {teacher.teacherTraining || "未登记"}
                    </dd>
                  </dl>
                  <div className="row">
                    {(can("training.edit") || can("teacher.edit")) && (
                      <Button variant="primary"
                        onClick={() => {
                          setTrainingOnly(true);
                          setEdit({ ...teacher });
                        }}
                      >
                        编辑培训记录
                      </Button>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          </Panel>
          </div>
          {tab === "availability" && (
            <Panel>
              <div className="stack">
                <h3>请假记录</h3>
                {data.leaves.filter((l) => l.teacherId === teacher.id)
                  .length ? (
                  data.leaves
                    .filter((l) => l.teacherId === teacher.id)
                    .slice()
                    .sort((a, b) =>
                      (b.submittedAt || b.start).localeCompare(
                        a.submittedAt || a.start,
                      ),
                    )
                    .map((l) => {
                      const canCancelThisLeave =
                        isEffectiveLeave(l) &&
                        can("teacher.leave") &&
                        getLeaveCancelBounds(l, operationsNow()).canCancel;
                      return (
                        <div key={l.id} className="inset row between">
                          <dl className="detail-pairs">
                            <dt>申请方式</dt>
                            <dd>
                              {(l.mode ?? "time_range") === "lessons"
                                ? `取消指定课节（${l.lessonIds?.length ?? l.affectedLessonIds?.length ?? 0} 节）`
                                : "按时间段请假"}
                              {l.source === "teacher"
                                ? " · 老师提交"
                                : l.source === "tm"
                                  ? " · TM 登记"
                                  : ""}
                            </dd>
                            <dt>请假时间</dt>
                            <dd>
                              {formatBeijingDateTime(l.start).slice(0, 16)} 至{" "}
                              {formatBeijingDateTime(l.end).slice(0, 16)}
                              {l.originalEnd
                                ? `（原至 ${formatBeijingDateTime(l.originalEnd).slice(0, 16)}）`
                                : ""}
                            </dd>
                            <dt>原因</dt>
                            <dd>{l.reason}</dd>
                            {l.waiveCancelPenalty && (
                              <>
                                <dt>扣款处理</dt>
                                <dd>已豁免老师取消扣款</dd>
                              </>
                            )}
                            {l.reviewNote && (
                              <>
                                <dt>审批备注</dt>
                                <dd>{l.reviewNote}</dd>
                              </>
                            )}
                            {l.cancelReason && (
                              <>
                                <dt>取消说明</dt>
                                <dd>
                                  {l.cancelEffectiveFrom
                                    ? `自 ${formatBeijingDateTime(l.cancelEffectiveFrom).slice(0, 16)} 起取消 · `
                                    : ""}
                                  {l.cancelReason}
                                  {l.cancelledBy ? `（${l.cancelledBy}）` : ""}
                                </dd>
                              </>
                            )}
                          </dl>
                          <div className="row">
                            <Badge tone={tone(l.status)}>{l.status}</Badge>
                            {isEffectiveLeave(l) && l.originalEnd && (
                              <Badge tone="info">已提前结束</Badge>
                            )}
                            {l.status === "待审批" && can("teacher.leave") && (
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => setReviewingLeave(l)}
                              >
                                去审批
                              </Button>
                            )}
                            {canCancelThisLeave && (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setCancellingLeave(l)}
                              >
                                取消请假
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })
                ) : (
                  <p className="muted">暂无请假记录</p>
                )}
              </div>
            </Panel>
          )}
        </>
      ) : (
        <>
          <PageHeader
            title="老师中心"
            description="了解老师的时间与教学情况，为学员找到合适的人选。"
            action={
              <>
                {can("teacher.export") && (
                  <DataTransferButton
                    direction="export"
                    size="sm"
                    onClick={() =>
                      exportCsv("老师档案", [
                        [
                          "老师",
                          "SO",
                          "状态",
                          "能教的类别",
                          "可上课时间",
                          "排课确认要求",
                        ],
                        ...filtered.map((t) => [
                          t.name,
                          t.so,
                          t.status,
                          t.categories.join("、"),
                          availabilitySummary(t),
                          t.needConfirm ? "排课前需确认" : "常规开放",
                        ]),
                      ])
                    }
                  />
                )}
                {can("teacher.create") && (
                  <Button
                    variant="primary"
                    onClick={() => setEdit(newTeacher())}
                  >
                    <Plus size={16} />
                    新建老师
                  </Button>
                )}
              </>
            }
          />
          {(can("teacher.edit") || can("training.edit")) && (
            <Tabs
              value={listTab}
              onChange={(v) => setListTab(v as "list" | "comms" | "training")}
              items={[
                { value: "list", label: "老师列表" },
                ...(can("teacher.edit")
                  ? [{ value: "comms", label: "公告与消息" }]
                  : []),
                ...(can("training.edit")
                  ? [{ value: "training", label: "Training Kit" }]
                  : []),
              ]}
            />
          )}
          {listTab === "comms" && can("teacher.edit") ? (
            <TeacherCommunicationsPanel />
          ) : listTab === "training" && can("training.edit") ? (
            <TrainingKitManagerPanel />
          ) : (
            <Panel>
            <div className="toolbar">
              <SearchInput
                value={q}
                onChange={(v) => update("q", v)}
                placeholder="搜索老师姓名或编号"
              />
              <Select
                className="ops-filter-select"
                aria-label="筛选 SO"
                value={so}
                onValueChange={(value) => setSo(value)}
              >
                <option>全部 SO</option>
                {Array.from(new Set(data.teachers.map((t) => t.so))).map(
                  (s) => (
                    <option key={s}>{s}</option>
                  ),
                )}
              </Select>
              <Select
                aria-label="任职状态"
                value={status}
                onValueChange={(value) => {
                  const next = new URLSearchParams(params);
                  next.delete("view");
                  next.set("status", value);
                  next.set("training", training);
                  setParams(next);
                }}
              >
                <option value="">全部任职状态</option>
                {["在职", "待离职", "已离职"].map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </Select>
              <Select
                aria-label="培训状态"
                value={training}
                onValueChange={(value) => {
                  const next = new URLSearchParams(params);
                  next.delete("view");
                  next.set("status", status);
                  next.set("training", value);
                  setParams(next);
                }}
              >
                <option value="">全部培训状态</option>
                <option value="completed">已完成培训</option>
                <option value="incomplete">未完成培训</option>
              </Select>
              <Select
                aria-label="筛选队伍"
                value={teamFilter}
                onValueChange={(value) => {
                  setTeamFilter(value);
                }}
              >
                <option value="">全部队伍</option>
                <option value="__unassigned__">待分配</option>
                {data.catalog
                  .filter((c) => c.type === "队伍" && c.enabled)
                  .map((c) => (
                    <option key={c.id} value={c.name}>{c.name}</option>
                  ))}
              </Select>
              <Select
                aria-label="筛选渠道"
                value={channelFilter}
                onValueChange={(value) => {
                  const next = new URLSearchParams(params);
                  value ? next.set("channel", value) : next.delete("channel");
                  if (value && projectFilter) {
                    const targetCh = data.catalog.find(
                      (c) => c.type === "渠道" && c.name === value,
                    );
                    const linked =
                      (targetCh &&
                        data.catalog.some(
                          (p) =>
                            p.type === "项目" &&
                            p.name === projectFilter &&
                            p.channelIds?.includes(targetCh.id),
                        )) ||
                      data.students.some(
                        (s) => s.channel === value && s.project === projectFilter,
                      );
                    if (!linked) next.delete("project");
                  }
                  setParams(next);
                }}
              >
                <option value="">全部渠道</option>
                {channelOptions.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </Select>
              <Select
                aria-label="筛选项目"
                value={projectFilter}
                onValueChange={(value) => {
                  const next = new URLSearchParams(params);
                  value ? next.set("project", value) : next.delete("project");
                  setParams(next);
                }}
              >
                <option value="">全部项目</option>
                {projectOptions.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </Select>
              <label className="select-row">
                <input
                  type="checkbox"
                  checked={lockFilter}
                  onChange={(event) => {
                    const next = new URLSearchParams(params);
                    if (event.target.checked) next.set("locks", "only");
                    else next.delete("locks");
                    setParams(next);
                  }}
                />
                仅看含锁课老师
              </label>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setSo("全部 SO");
                  setTeamFilter("");
                  setParams({});
                }}
              >
                清除全部筛选
              </Button>
              <small style={{ marginLeft: "auto" }}>
                共 {filtered.length} 位老师
              </small>
              <Button
                size="sm"
                aria-expanded={columnsOpen}
                onClick={() => setColumnsOpen(!columnsOpen)}
              >
                <SlidersHorizontal size={14} />
                显示列
              </Button>
            </div>
            {columnsOpen && (
              <div className="inset row wrap" style={{ marginBottom: 16 }}>
                {columns.map((column) => (
                  <label className="select-row" key={column.key}>
                    <input
                      type="checkbox"
                      checked={
                        columnVisibility[column.key] ?? column.defaultVisible
                      }
                      disabled={column.key === "name"}
                      onChange={(event) =>
                        setColumnVisibility((current) => ({
                          ...current,
                          [column.key]: event.target.checked,
                        }))
                      }
                    />
                    {column.label}
                  </label>
                ))}
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => setColumnVisibility({})}
                >
                  恢复默认
                </Button>
              </div>
            )}
            <div className="table-wrap">
              <table className="teachers-list-table">
                <thead>
                  <tr>
                    {visibleColumns.map((column) => (
                      <th key={column.key}>{column.label}</th>
                    ))}
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {listPage.rows.map((t) => (
                    <tr
                      key={t.id}
                      className="ops-click-row"
                      onClick={() => navigate(`/teachers/${t.id}`)}
                    >
                      {visibleColumns.map((column) => (
                        <td
                          key={column.key}
                          className={
                            column.key === "categories"
                              ? "teachers-categories-cell"
                              : undefined
                          }
                        >
                          {column.render(t)}
                        </td>
                      ))}
                      <td>
                        <ArrowRight size={16} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ListPagination
              total={filtered.length}
              page={listPage.page}
              onChange={listPage.setPage}
            />
            {!filtered.length && <EmptyState title="没有符合条件的老师" />}
          </Panel>
          )}
        </>
      )}
      {card && <ProfileCard content={card} onClose={() => setCard(null)} />}
      <Modal
        drawer={!trainingOnly}
        open={!!edit}
        onClose={closeTeacherEditor}
        title={
          trainingOnly
            ? "编辑培训记录"
            : data.teachers.some((t) => t.id === edit?.id)
              ? "编辑老师"
              : "新建老师"
        }
        width={560}
        footer={
          <>
            <Button onClick={closeTeacherEditor}>
              取消
            </Button>
            <Button
              variant="primary"
              data-diagnostic-action="save-teacher"
              disabled={
                photoLoading ||
                mediaLoading ||
                Boolean(
                  edit?.quizScore != null &&
                    (!Number.isFinite(edit.quizScore) ||
                      edit.quizScore < 0 ||
                      edit.quizScore > 100),
                ) ||
                (!trainingOnly &&
                  (!edit?.name.trim() ||
                    !edit?.so ||
                    !edit.categories.length ||
                    Boolean(edit && availabilityInputError(edit))))
              }
              onClick={() =>
                edit &&
                saveTeacher(
                  trainingOnly
                    ? {
                        ...(data.teachers.find((t) => t.id === edit.id) ||
                          edit),
                        trained: edit.trained,
                        quizScore: edit.quizScore,
                        newTutorTraining: edit.newTutorTraining,
                        rcTraining: edit.rcTraining,
                        titTraining: edit.titTraining,
                        teacherTraining: edit.teacherTraining,
                      }
                    : {
                        ...edit,
                        tags: edit.tags
                          .map((tag) => tag.trim())
                          .filter(Boolean),
                        availabilitySource: can("availability.edit")
                          ? "entered"
                          : edit.availabilitySource,
                      },
                )
              }
            >
              {trainingOnly ? "保存培训记录" : "保存老师"}
            </Button>
          </>
        }
      >
        {edit && (
          <div className="stack">
            {!trainingOnly && (
              <>
                <fieldset
                  disabled={!can("teacher.edit")}
                  style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
                  className="stack"
                >
                  <h3 className="teacher-form-section-title is-first-section">基本信息</h3>
                  <Field label="英文名" required>
                    <input
                      value={edit.name}
                      onChange={(e) =>
                        setEdit({ ...edit, name: e.target.value })
                      }
                      placeholder="输入老师姓名"
                    />
                  </Field>
                  <Field label="头像">
                    <div className="teacher-photo-picker">
                      <div className="teacher-photo-upload">
                        <TeacherPhoto teacher={edit} size={72} />
                        <div className="teacher-photo-upload-content">
                          <strong>
                            {edit.photo && !defaultPhotos.includes(edit.photo)
                              ? "自定义头像"
                              : "默认头像"}
                          </strong>
                          <small>支持 PNG、JPG、WebP，大小不超过 1 MB</small>
                          <Button
                            size="sm"
                            disabled={photoLoading}
                            onClick={() => photoInputRef.current?.click()}
                          >
                            <Upload size={16} />
                            {photoLoading
                              ? "正在读取…"
                              : edit.photo &&
                                  !defaultPhotos.includes(edit.photo)
                                ? "更换头像"
                                : "上传头像"}
                          </Button>
                        </div>
                      </div>
                      <div className="teacher-photo-default-label">
                        或选择默认头像
                      </div>
                      <div
                        className="teacher-avatar-options"
                        role="group"
                        aria-label="默认头像"
                      >
                        {defaultPhotos.map((photo, index) => (
                          <button
                            type="button"
                            key={photo}
                            className="teacher-avatar-option"
                            aria-label={`默认头像 ${index + 1}`}
                            aria-pressed={edit.photo === photo}
                            disabled={photoLoading}
                            onClick={() => {
                              setPhotoError("");
                              setEdit({ ...edit, photo });
                            }}
                          >
                            <img src={photo} alt="" />
                            <span>头像 {index + 1}</span>
                            {edit.photo === photo && (
                              <span className="teacher-avatar-check">
                                <Check size={12} />
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                      <input
                        ref={photoInputRef}
                        type="file"
                        hidden
                        accept="image/png,image/jpeg,image/webp"
                        aria-label="上传老师头像"
                        disabled={photoLoading}
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = "";
                          if (!file) return;
                          setPhotoError("");
                          if (
                            !["image/png", "image/jpeg", "image/webp"].includes(
                              file.type,
                            ) ||
                            file.size > 1024 * 1024
                          ) {
                            setPhotoError(
                              "请选择 1 MB 以内的 PNG、JPG 或 WebP 图片",
                            );
                            return;
                          }
                          const teacherId = edit.id;
                          setPhotoLoading(true);
                          if (businessMode()) {
                            void uploadRawFile(file)
                              .then((photo) => {
                                setEdit((current) =>
                                  current?.id === teacherId
                                    ? { ...current, photo }
                                    : current,
                                );
                                setPhotoLoading(false);
                              })
                              .catch(() => {
                                setPhotoLoading(false);
                                setPhotoError("头像上传失败，请重新选择");
                              });
                            return;
                          }
                          const reader = new FileReader();
                          reader.onload = () => {
                            const photo = reader.result;
                            if (typeof photo === "string")
                              setEdit((current) =>
                                current?.id === teacherId
                                  ? { ...current, photo }
                                  : current,
                              );
                            setPhotoLoading(false);
                          };
                          reader.onerror = () => {
                            setPhotoLoading(false);
                            setPhotoError("头像读取失败，请重新选择");
                          };
                          reader.readAsDataURL(file);
                        }}
                      />
                      {photoError && (
                        <p className="teacher-photo-error" role="alert">
                          {photoError}
                        </p>
                      )}

                    </div>
                  </Field>
                  <div className="form-grid">
                    <Field label="联系手机">
                      <input
                        value={edit.phone}
                        onChange={(e) =>
                          setEdit({
                            ...edit,
                            phone: e.target.value,

                          })
                        }
                      />
                    </Field>
                    <Field label="在职状态">
                      <Select
                        value={edit.status}
                        disabled={edit.status !== "在职"}
                        onValueChange={(value) => {
                          const status = (["在职"] as const).find(
                            (item) => item === value,
                          );
                          if (status) setEdit({ ...edit, status });
                        }}
                      >
                        {(edit.status === "待离职"
                          ? ["在职", "待离职", "已离职"]
                          : ["在职", "已离职"]
                        ).map((status) => (
                          <option key={status} disabled={status !== "在职"}>
                            {status}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </div>
                  <div className="form-grid">
                    <Field label="SO" required>
                      <Select
                        value={edit.so}
                        onValueChange={(value) =>
                          setEdit({ ...edit, so: value })
                        }
                      >
                        {!data.catalog.some((c) => c.type === "SO" && c.enabled) && (
                          <option value="">请先在设置中新增 SO</option>
                        )}
                        {data.catalog
                          .filter((c) => c.type === "SO" && c.enabled)
                          .map((c) => (
                            <option key={c.id}>{c.name}</option>
                          ))}
                      </Select>
                      {!data.catalog.some((c) => c.type === "SO" && c.enabled) &&
                        can("basics.manage") && (
                          <button
                            type="button"
                            className="text-link"
                            onClick={() => {
                              setEdit(null);
                              navigate("/settings?tab=basics&catalog=SO");
                            }}
                          >
                            前往设置维护 SO
                          </button>
                        )}
                    </Field>
                    <Field label="负责 TM">
                      <Select
                        value={edit.tmAccountId || ""}
                        onValueChange={(tmAccountId) => {
                          setEdit({
                            ...edit,
                            tmAccountId,
                          });
                        }}
                      >
                        <option value="">待分配</option>
                        {data.accounts
                          .filter((a) => a.enabled && a.roleId === "tm")
                          .map((a) => (
                            <option value={a.id} key={a.id}>
                              {a.name}
                            </option>
                          ))}
                      </Select>
                    </Field>
                  </div>
                  <div className="form-grid">
                    <Field label="所属队伍">
                      <Select
                        aria-label="所属队伍"
                        value={edit.team || ""}
                        onValueChange={(team) =>
                          setEdit({ ...edit, team: team || undefined, group: undefined })
                        }
                      >
                        <option value="">待分配</option>
                        {data.catalog
                          .filter((c) => c.type === "队伍" && (c.enabled || c.name === edit.team))
                          .map((t) => (
                            <option key={t.id} value={t.name} disabled={!t.enabled}>
                              {t.name}{!t.enabled ? "（已停用）" : ""}
                            </option>
                          ))}
                      </Select>
                    </Field>
                  </div>
                  <h3 className="teacher-form-section-title">教学信息</h3>
                  <Field label="可授教材">
                    <MaterialPicker
                      label="可授教材"
                      catalog={data.catalog}
                      value={edit.materialIds || []}
                      onChange={materialIds => setEdit({...edit, materialIds})}
                      onManageMaterials={
                        can("basics.manage")
                          ? () => {
                              setEdit(null);
                              navigate("/settings?tab=basics&catalog=教材");
                            }
                          : undefined
                      }
                    />
                  </Field>
                  <Field label="能教的类别" required>
                    <div className="row wrap">
                      {["少儿", "成人", "商务", "雅思", "零基础", "托福"].map(
                        (c) => (
                          <label key={c} className="select-row">
                            <input
                              type="checkbox"
                              checked={edit.categories.includes(c)}
                              onChange={(e) =>
                                setEdit({
                                  ...edit,
                                  categories: e.target.checked
                                    ? [...edit.categories, c]
                                    : edit.categories.filter((x) => x !== c),
                                })
                              }
                            />
                            {c}
                          </label>
                        ),
                      )}
                    </div>
                  </Field>
                  <div className="form-grid">
                    <Field label="口音等级">
                      <Select
                        value={edit.accent}
                        onValueChange={(value) =>
                          setEdit({ ...edit, accent: value })
                        }
                      >
                        {[
                          ...new Set([
                            ...(edit.accent ? [edit.accent] : []),
                            "A",
                            "B+",
                            "B",
                            "C",
                          ]),
                        ].map((v) => (
                          <option key={v}>{v}</option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="导师等级">
                      <Select
                        value={edit.level}
                        onValueChange={(value) =>
                          setEdit({ ...edit, level: value })
                        }
                      >
                        {[
                          ...new Set([
                            ...(edit.level ? [edit.level] : []),
                            "A",
                            "B",
                            "T1",
                            "T2",
                            "T3",
                            "T4",
                          ]),
                        ].map((v) => (
                          <option key={v}>{v}</option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="计薪方式">
                      <Select
                        autoFocus={editPayMode}
                        value={edit.payMode ?? ""}
                        onValueChange={(mode) => {
                          setEdit({
                            ...edit,
                            payMode: mode === "OP" || mode === "NP" ? mode : undefined,
                          });
                        }}
                      >
                        <option value="">请选择</option>
                        <option value="OP">OP · 固定课表计薪</option>
                        <option value="NP">NP · 预约结果计薪</option>
                      </Select>
                    </Field>
                  </div>
                  <div role="group" aria-label="证书" className="stack">
                    <span>证书</span>
                    <div className="row wrap">
                      {[...certificateOptions, "其他"].map((option) => (
                        <label className="select-row" key={option}>
                          <input
                            type="checkbox"
                            checked={
                              option === "其他"
                                ? otherCertificates.length > 0
                                : certificates.some(
                                    (value) => value.toUpperCase() === option,
                                  )
                            }
                            onChange={(event) =>
                              toggleCertificate(option, event.target.checked)
                            }
                          />
                          {option}
                        </label>
                      ))}
                    </div>
                    {otherCertificates.some((value) => value !== "其他") && (
                      <small className="muted">
                        其他证书：
                        {otherCertificates
                          .filter((value) => value !== "其他")
                          .join("、")}
                      </small>
                    )}
                  </div>
                  <Field label="教育背景"><textarea value={edit.educationBackground || ""} onChange={e=>setEdit({...edit,educationBackground:e.target.value})}/></Field>
                  <Field label="教学经验">
                    <textarea
                      value={edit.teachingExperience || ""}
                      onChange={(e) =>
                        setEdit({ ...edit, teachingExperience: e.target.value })
                      }
                    />
                  </Field>
                  <div className="field">
                    <label>老师标签</label>
                    <TeacherTagPicker
                      catalog={data.catalog}
                      values={edit.tags}
                      onChange={(tags) => setEdit({ ...edit, tags })}
                    />
                  </div>
                  <h3 className="teacher-form-section-title">对外介绍</h3>
                  <Field label="教师寄语与教学特色">
                    <textarea
                      value={edit.teachingPhilosophy || ""}
                      onChange={(e) =>
                        setEdit({ ...edit, teachingPhilosophy: e.target.value })
                      }
                    />
                  </Field>
                  <Field label="展示照片（仅内部查看）">
                    <div className="teacher-media-row">
                      <input
                        ref={displayPhotosInputRef}
                        type="file"
                        aria-label="选择展示照片"
                        hidden
                        multiple
                        accept={teacherMedia.photos.types.join(",")}
                        disabled={mediaLoading}
                        onChange={(event) =>
                          void readTeacherMedia(event, "photos")
                        }
                      />
                      <button
                        type="button"
                        className="teacher-media-upload"
                        disabled={mediaLoading}
                        onClick={() => displayPhotosInputRef.current?.click()}
                      >
                        <Plus size={20} aria-hidden="true" />
                        添加照片
                      </button>
                      {edit.photos?.map((photo, index) => (
                        <div className="teacher-media-preview" key={index}>
                          <TeacherMediaPreview
                            source={photo}
                            alt={`展示照片 ${index + 1}`}
                          />
                          <button
                            type="button"
                            className="teacher-media-remove"
                            aria-label={`移除展示照片 ${index + 1}`}
                            onClick={() =>
                              setEdit({
                                ...edit,
                                photos: edit.photos?.filter(
                                  (_, i) => i !== index,
                                ),
                              })
                            }
                          >
                            <X size={14} aria-hidden="true" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </Field>
                  <Field label="介绍视频">
                    <div className="teacher-media-row">
                      <input
                        ref={videoInputRef}
                        type="file"
                        aria-label="选择介绍视频"
                        hidden
                        accept={teacherMedia.introVideo.types.join(",")}
                        disabled={mediaLoading}
                        onChange={(event) =>
                          void readTeacherMedia(event, "introVideo")
                        }
                      />
                      <button
                        type="button"
                        className="teacher-media-upload"
                        disabled={mediaLoading}
                        onClick={() => videoInputRef.current?.click()}
                      >
                        <Plus size={20} aria-hidden="true" />
                        {isUploadedVideo(edit.introVideo)
                          ? "更换视频"
                          : "添加视频"}
                      </button>
                      {edit.introVideo && isUploadedVideo(edit.introVideo) && (
                        <div className="teacher-media-preview teacher-media-preview-video">
                          <TeacherMediaPreview source={edit.introVideo} />
                          <button
                            type="button"
                            className="teacher-media-remove"
                            aria-label="移除介绍视频"
                            onClick={() => setEdit({ ...edit, introVideo: "" })}
                          >
                            <X size={14} aria-hidden="true" />
                          </button>
                        </div>
                      )}
                      {edit.introVideo && (
                        <TeacherVideoDownloadButton source={edit.introVideo} teacherName={edit.name} />
                      )}
                    </div>
                  </Field>
                  {mediaError && (
                    <p className="teacher-photo-error" role="alert">
                      {mediaError}
                    </p>
                  )}
                  {!isUploadedVideo(edit.introVideo) && (
                    <Field label="介绍视频链接">
                      <input
                        type="url"
                        placeholder="https://"
                        value={edit.introVideo || ""}
                        disabled={mediaLoading}
                        onChange={(event) =>
                          setEdit({ ...edit, introVideo: event.target.value })
                        }
                      />
                    </Field>
                  )}
                </fieldset>
                <div className="stack-sm">
                  <h3 className="teacher-form-section-title">排课信息</h3>
                  <fieldset
                    disabled={!can("teacher.edit")}
                    className="teacher-form-fieldset"
                  >
                    <Field label="开课日期">
                      <DatePicker
                        placeholder="开课日期"
                        mode="date"
                        value={edit.startDate || ""}
                        onValueChange={(startDate) =>
                          setEdit({ ...edit, startDate })
                        }
                      />
                    </Field>
                  </fieldset>
                  <h4>每周常规可用时间</h4>
                  <WeeklyAvailabilityEditor
                    key={edit.id}
                    value={edit}
                    disabled={!can("availability.edit")}
                    legacy={edit.availabilitySource === "legacy"}
                    onChange={(value) =>
                      setEdit({
                        ...edit,
                        ...value,
                        availabilitySource: "entered",
                      })
                    }
                  />
                  {affectedLessons(edit).length > 0 && (
                    <div className="notice notice-danger">
                      <AlertTriangle size={18} />
                      <span>
                        调整后与 {affectedLessons(edit).length}{" "}
                        节未开始课程冲突，请先处理冲突课次，或前往「可上课时间」页签设置未来生效日期。
                      </span>
                    </div>
                  )}
                </div>
                <label className="select-row">
                  <input
                    type="checkbox"
                    disabled={!can("teacher.edit")}
                    checked={edit.needConfirm}
                    onChange={(e) =>
                      setEdit({ ...edit, needConfirm: e.target.checked })
                    }
                  />
                  排课前需要先和老师确认
                </label>
              </>
            )}
            <fieldset
              disabled={!can("training.edit") && !can("teacher.edit")}
              style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
              className="stack"
            >
              <h3 className={`teacher-form-section-title${trainingOnly ? " is-first-section" : ""}`}>
                {trainingOnly ? "培训记录" : "培训与内部记录"}
              </h3>
              <label className="select-row">
                <input
                  type="checkbox"
                  checked={edit.trained}
                  onChange={(e) =>
                    setEdit({
                      ...edit,
                      trained: e.target.checked,
                    })
                  }
                />
                视频培训已完成
              </label>
              <div className="form-grid">
                <Field label="quiz 成绩">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="any"
                    value={edit.quizScore ?? ""}
                    placeholder="未登记"
                    onChange={(e) =>
                      setEdit({
                        ...edit,
                        quizScore:
                          e.target.value === "" ? null : Number(e.target.value),
                      })
                    }
                  />
                </Field>
                {edit.quizScore != null &&
                  (edit.quizScore < 0 || edit.quizScore > 100) && (
                    <p role="alert">quiz 成绩需在 0–100 分之间</p>
                  )}
                {trainingFields.map((field) => (
                  <Field key={field.key} label={field.label}>
                    <Select
                      value={edit[field.key] || "未登记"}
                      onValueChange={(value) => {
                        const status = trainingStatuses.find(
                          (item) => item === value,
                        );
                        if (status) setEdit({ ...edit, [field.key]: status });
                      }}
                    >
                      {trainingStatuses.map((status) => (
                        <option key={status}>{status}</option>
                      ))}
                    </Select>
                  </Field>
                ))}
              </div>
              <Field label="老师培训">
                <textarea
                  value={edit.teacherTraining || ""}
                  onChange={(e) =>
                    setEdit({ ...edit, teacherTraining: e.target.value })
                  }
                  placeholder="填写培训记录或说明"
                />
              </Field>
              {!trainingOnly && (
                <fieldset
                  className="teacher-form-fieldset"
                  disabled={!can("teacher.edit")}
                >
                  <Field label="内部备注">
                    <textarea
                      value={edit.notes || ""}
                      onChange={(e) =>
                        setEdit({ ...edit, notes: e.target.value })
                      }
                    />
                  </Field>
                </fieldset>
              )}
            </fieldset>
          </div>
        )}
      </Modal>
      <Modal
        open={!!availabilityConflictBlock}
        onClose={() => setAvailabilityConflictBlock(null)}
        title={
          availabilityConflictBlock?.mode === "clear_pending"
            ? "无法撤销待生效课表"
            : "无法保存可上课时间"
        }
        width={560}
        footer={
          <>
            {availabilityConflictBlock?.mode === "save" &&
              availabilityConflictBlock.source === "availability_tab" &&
              availabilityConflictBlock.suggestedDate && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    const nextDate = availabilityConflictBlock.suggestedDate!;
                    setScheduleEffectiveDate(nextDate);
                    setAvailabilityConflictBlock(null);
                    toast(`已将课表生效日期设为 ${nextDate}，确认后请点击「保存可用时间」`);
                  }}
                >
                  改用 {availabilityConflictBlock.suggestedDate} 起生效
                </Button>
              )}
            <Button
              variant="primary"
              onClick={() => setAvailabilityConflictBlock(null)}
            >
              我知道了，返回修改
            </Button>
          </>
        }
      >
        {availabilityConflictBlock && (
          <div className="stack">
            <div className="notice notice-danger">
              <AlertTriangle size={18} />
              <span>
                {availabilityConflictBlock.mode === "clear_pending"
                  ? `当前有 ${availabilityConflictBlock.conflicts.length} 节未开始课程依赖待生效课表，不可直接撤销；请先联系对应教务取消课程或换老师后再撤销。`
                  : `调整后的可用时间与 ${availabilityConflictBlock.conflicts.length} 节未开始课程存在时间冲突，为避免既定课程落入不可授课时段或漏算薪资，不可直接保存。`}
              </span>
            </div>

            <div className="availability-conflict-card">
              <div className="availability-conflict-head">
                <strong>
                  冲突课次清单（共 {availabilityConflictBlock.conflicts.length} 节，涉及{" "}
                  {conflictStudentCount} 位学员）
                </strong>
                <Badge tone="danger">
                  {availabilityConflictBlock.conflicts.length} 节冲突
                </Badge>
              </div>
              <div className="availability-conflict-list">
                <table className="availability-conflict-table">
                  <thead>
                    <tr>
                      <th>上课时间</th>
                      <th>学员</th>
                      <th>负责教务</th>
                    </tr>
                  </thead>
                  <tbody>
                    {availabilityConflictBlock.conflicts.map((lesson) => {
                      const st = indexes.studentsById.get(lesson.studentId);
                      const ownerAccount = st?.ownerAccountId
                        ? data.accounts.find((a) => a.id === st.ownerAccountId)
                        : undefined;
                      const ownerName =
                        ownerAccount?.name || st?.owner?.trim() || "待分配";
                      return (
                        <tr key={lesson.id}>
                          <td>
                            <span className="availability-conflict-time">
                              {lesson.date} {lesson.time}
                            </span>
                          </td>
                          <td>{st?.name || lesson.studentId}</td>
                          <td>
                            <span className="availability-conflict-owner">
                              {ownerName}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="inset availability-conflict-guide">
              <strong>处理方式</strong>
              {availabilityConflictBlock.mode === "clear_pending" ? (
                <p className="muted">
                  请联系上述负责教务将相关课次取消后重新排课或更换老师，再重新撤销待生效课表。
                </p>
              ) : (
                <ul>
                  <li>
                    <strong>处理已有课程</strong>：联系上述负责教务取消课程（如需调整时间请先取消再重新排课）或更换老师后，再重新保存。
                  </li>
                  <li>
                    <strong>延后课表生效日期</strong>：
                    {availabilityConflictBlock.suggestedDate ? (
                      <>
                        {availabilityConflictBlock.source === "edit_modal"
                          ? "前往老师详情「可上课时间」页签，"
                          : ""}
                        将课表生效日期设为{" "}
                        <strong className="availability-conflict-time">
                          {availabilityConflictBlock.suggestedDate}
                        </strong>{" "}
                        或之后，新课表将按期生效且不影响现有排课。
                      </>
                    ) : (
                      "填写所有冲突课次结束后的未来日期，新课表将从生效日起切换。"
                    )}
                  </li>
                </ul>
              )}
            </div>
          </div>
        )}
      </Modal>
      <Modal
        open={leave && !!teacher}
        onClose={() => setLeave(false)}
        title={`${teacher?.name} 请假 / 取消课`}
        footer={
          <>
            <Button disabled={leaveSaving} onClick={() => setLeave(false)}>取消</Button>
            <Button
              variant="primary"
              disabled={
                leaveSaving ||
                !reason.trim() ||
                (leaveMode === "lessons"
                  ? leaveLessonIds.length === 0
                  : !start || !end || leaveEndBound < leaveStartBound)
              }
              onClick={async () => {
                if (!teacher || leaveSaving) return;
                setLeaveSaving(true);
                try {
                  await run(
                    {
                      type: "teacher.leave",
                      teacherId: teacher.id,
                      mode: leaveMode,
                      ...(leaveMode === "lessons"
                        ? { lessonIds: leaveLessonIds }
                        : { start: leaveStartBound, end: leaveEndBound }),
                      reason,
                      cancelLessons: false,
                      ...(waiveCancelPenalty ? { waiveCancelPenalty: true } : {}),
                    },
                    () => setLeave(false),
                  );
                } finally {
                  setLeaveSaving(false);
                }
              }}
            >
              {leaveSaving ? "登记中…" : "确认登记"}
            </Button>
          </>
        }
      >
        <div className="stack">
          <Tabs
            value={leaveMode}
            onChange={(next) =>
              setLeaveMode(next === "lessons" ? "lessons" : "time_range")
            }
            items={[
              { value: "time_range", label: "按时间段请假" },
              { value: "lessons", label: "取消指定课节" },
            ]}
          />
          {leaveMode === "time_range" ? (
            <>
              <Field label="开始时间" required>
                <div className="ops-leave-dt-row">
                  <DatePicker
                    aria-label="开始日期"
                    placeholder="年 / 月 / 日"
                    mode="date"
                    min={DEMO_TODAY}
                    value={start}
                    onValueChange={(nextValue) => {
                      setStart(nextValue);
                      if (nextValue && (!end || end < nextValue)) {
                        setEnd(nextValue);
                      }
                    }}
                  />
                  <TimePicker
                    label="开始时刻"
                    showSeconds
                    value={leaveStartTime}
                    onChange={setLeaveStartTime}
                  />
                </div>
              </Field>
              <Field label="结束时间" required>
                <div className="ops-leave-dt-row">
                  <DatePicker
                    aria-label="结束日期"
                    placeholder="年 / 月 / 日"
                    mode="date"
                    min={start || DEMO_TODAY}
                    value={end}
                    onValueChange={(nextValue) => setEnd(nextValue)}
                  />
                  <TimePicker
                    label="结束时刻"
                    showSeconds
                    value={leaveEndTime}
                    onChange={setLeaveEndTime}
                  />
                </div>
              </Field>
            </>
          ) : (
            <div className="stack">
              <strong>选择需要取消的未开始课程（{upcoming.length} 节可选）</strong>
              {upcoming.length ? (
                <div className="inset stack">
                  {upcoming.map((item) => {
                    const student = data.students.find(
                      (s) => s.id === item.studentId,
                    );
                    const checked = leaveLessonIds.includes(item.id);
                    return (
                      <label key={item.id} className="row between">
                        <span className="row">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setLeaveLessonIds((prev) =>
                                e.target.checked
                                  ? [...prev, item.id]
                                  : prev.filter((id) => id !== item.id),
                              );
                            }}
                          />
                          <span>
                            {item.date} {item.time} · {student?.name || item.studentId}
                          </span>
                        </span>
                        <small className="muted">{item.duration} 分钟</small>
                      </label>
                    );
                  })}
                </div>
              ) : (
                <p className="muted">该老师当前暂无未来未开始课程。</p>
              )}
            </div>
          )}
          <Field label="原因" required>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          <label className="row">
            <input
              type="checkbox"
              checked={waiveCancelPenalty}
              onChange={(e) => setWaiveCancelPenalty(e.target.checked)}
            />
            <span>特殊情况豁免老师取消扣款</span>
          </label>
          <div className="notice">
            <AlertTriangle size={18} />
            <span>
              本次涉及 {affected.length} 节未开始课程，共{" "}
              {new Set(affected.map((l) => l.studentId)).size} 位学员。
            </span>
          </div>
          <p className="muted">
            登记后不会自动取消课程，将标记受影响课程并通知负责教务逐节跟进学员。
          </p>
        </div>
      </Modal>
      <LeaveReviewModal
        leave={reviewingLeave}
        onClose={() => setReviewingLeave(null)}
      />
      <CancelLeaveModal
        leave={cancellingLeave}
        teacherName={teacher?.name}
        onClose={() => setCancellingLeave(null)}
      />
      <Modal
        open={offboard && !!teacher}
        onClose={() => { if (!offboardSubmitting.current) setOffboard(false); }}
        title={`办理 ${teacher?.name} 离职`}
        width={460}
        footer={
          <>
            <Button disabled={offboardBusy} onClick={() => setOffboard(false)}>取消</Button>
            <Button
              variant="danger-solid"
              disabled={!reason.trim() || !payrollEndDate || teacher?.status !== "在职"}
              loading={offboardBusy}
              onClick={async () => {
                if (!teacher || offboardSubmitting.current) return;
                offboardSubmitting.current = true;
                setOffboardBusy(true);
                try {
                  await run(
                    {
                      type: "teacher.offboard",
                      teacherId: teacher.id,
                      reason,
                      effectiveDate: payrollEndDate,
                      payrollEndDate,
                    },
                    () => setOffboard(false),
                  );
                } finally {
                  offboardSubmitting.current = false;
                  setOffboardBusy(false);
                }
              }}
            >
              {offboardBusy ? "正在办理离职" : "确认离职"}
            </Button>
          </>
        }
      >
        <div className="stack">
          <div className={`notice${offboardPreview.totalStudentCount || offboardPreview.unstartedLessonCount ? " notice-danger" : ""}`}>
            <AlertTriangle size={18} />
            <span>
              {offboardPreview.unstartedLessonCount
                ? `该老师有 ${offboardPreview.noticeStudentCount} 位学员，合计 ${offboardPreview.unstartedLessonCount} 节未结束已排课程。发起后将通知相关教务，待教务在「学员」列表中全部勾选「老师离职通知」后离职申请生效。`
                : offboardPreview.boundOnlyStudentCount
                  ? `该老师有 ${offboardPreview.boundOnlyStudentCount} 位已绑定学员，目前暂无未结束已排课程（无需提前勾选通知）。确认后离职申请将直接生效，到达离职生效时间后正式离职并解除绑定。`
                  : "老师发起离职后将立即无法参与排课，目前该老师没有未结束已排课程或需要跟进的学员。"}
            </span>
          </div>
          <Field label="离职生效时间" required>
            <DatePicker
              aria-label="离职生效时间"
              min={businessMode() ? configureBusinessClock() : DEMO_TODAY}
              required
              disabled={offboardBusy}
              value={payrollEndDate}
              onValueChange={setPayrollEndDate}
            />
          </Field>
          <small>
            离职生效时间同时等于薪资结算截止时间（含当天）。发起离职后老师立即停止排课，生效日及之前既有课程照常进行，到期后正式离职并停用老师端账号。
          </small>
          <Field label="离职原因" required>
            <textarea
              disabled={offboardBusy}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
        </div>
      </Modal>
      <Modal
        open={editOffboardOpen && !!teacher?.offboarding}
        onClose={() => { if (!editOffboardBusy) setEditOffboardOpen(false); }}
        title={`修改 ${teacher?.name} 离职生效时间`}
        width={440}
        footer={
          <>
            <Button disabled={editOffboardBusy} onClick={() => setEditOffboardOpen(false)}>取消</Button>
            <Button
              variant="primary"
              disabled={!editEffectiveDate || editOffboardBusy}
              loading={editOffboardBusy}
              onClick={async () => {
                if (!teacher) return;
                setEditOffboardBusy(true);
                try {
                  await run(
                    {
                      type: "teacher.offboard.update",
                      teacherId: teacher.id,
                      effectiveDate: editEffectiveDate,
                      reason: editOffboardReason.trim() || undefined,
                    },
                    () => setEditOffboardOpen(false),
                  );
                } finally {
                  setEditOffboardBusy(false);
                }
              }}
            >
              保存离职生效时间
            </Button>
          </>
        }
      >
        <div className="stack">
          <Field label="离职生效时间" required>
            <DatePicker
              aria-label="修改离职生效时间"
              min={businessMode() ? configureBusinessClock() : DEMO_TODAY}
              required
              disabled={editOffboardBusy}
              value={editEffectiveDate}
              onValueChange={setEditEffectiveDate}
            />
          </Field>
          <small>
            离职生效时间同时作为薪资结算截止时间（含当天）。若申请已确认生效且日期提前，系统将同步取消新日期之后的未开始课程。
          </small>
          <Field label="离职原因">
            <textarea
              disabled={editOffboardBusy}
              value={editOffboardReason}
              onChange={(e) => setEditOffboardReason(e.target.value)}
            />
          </Field>
        </div>
      </Modal>
      <Modal
        open={cancelOffboardOpen && !!teacher?.offboarding}
        onClose={() => { if (!cancelOffboardBusy) setCancelOffboardOpen(false); }}
        title={`撤销 ${teacher?.name} 离职申请`}
        width={440}
        footer={
          <>
            <Button disabled={cancelOffboardBusy} onClick={() => setCancelOffboardOpen(false)}>取消</Button>
            <Button
              variant="danger-solid"
              loading={cancelOffboardBusy}
              onClick={async () => {
                if (!teacher) return;
                setCancelOffboardBusy(true);
                try {
                  await run(
                    {
                      type: "teacher.offboard.cancel",
                      teacherId: teacher.id,
                      reason: cancelOffboardReason.trim() || undefined,
                    },
                    () => setCancelOffboardOpen(false),
                  );
                } finally {
                  setCancelOffboardBusy(false);
                }
              }}
            >
              确认撤销离职
            </Button>
          </>
        }
      >
        <div className="stack">
          <div className={`notice${teacher?.offboarding?.status === "scheduled" ? " notice-danger" : ""}`}>
            <AlertTriangle size={18} />
            <span>
              {teacher?.offboarding?.status === "scheduled"
                ? "该离职申请已确认生效，原生效时间之后的课程已被取消。撤销后老师将恢复在职与排课资格，但已取消课程不会自动恢复，需由教务重新排课。"
                : "撤销后老师将立即恢复「在职」状态与排课资格，已生成的教务离职通知待办将自动关闭，并同步通知老师端。"}
            </span>
          </div>
          <Field label="撤销说明">
            <textarea
              disabled={cancelOffboardBusy}
              placeholder="选填，将同步通知老师"
              value={cancelOffboardReason}
              onChange={(e) => setCancelOffboardReason(e.target.value)}
            />
          </Field>
        </div>
      </Modal>
    </div>
  );
}
