import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import {
  checkInWindowStatus,
  DEMO_TODAY,
  canEditReportInPayPeriod,
  isTeacherAbsent,
  isTeacherStudentAbsent,
  requiresPostClassPhoto,
  rulesForPeriod,
  type Announcement,
  type CheckInWindowStatus,
  type Command,
  type DemoState,
  type Feedback,
  type Lesson,
  type Report,
  type Student,
  type StudentFeedback,
  type Teacher,
  type TeacherCheckIn,
  type TeacherMessage,
  type TrainingAttempt,
  type TrainingCourse,
} from "@crazytalk/shared";
import { businessMode, useDemo } from "@crazytalk/shared/react";
import en from "../locales/en";
import zh from "../locales/zh";
import type { Language, TextKey } from "../locales";

export type TeacherPortalValue = {
  data: DemoState;
  act: (command: Command) => Promise<unknown> | unknown;
  teacher: Teacher | undefined;
  lessons: Lesson[];
  students: Student[];
  reports: Report[];
  feedback: Feedback[];
  studentFeedbacks: StudentFeedback[];
  checkIns: TeacherCheckIn[];
  announcements: Announcement[];
  messages: TeacherMessage[];
  trainingCourses: TrainingCourse[];
  trainingAttempts: TrainingAttempt[];
  pendingLessons: Lesson[];
  unreadCount: number;
  checkInStatus: CheckInWindowStatus;
  studentCancelMinutes: number;
  language: Language;
  setLanguage: (lang: Language) => void;
  t: (key: TextKey) => string;
  basePath: string;
  to: (path: string) => string;
  go: (path: string, options?: { replace?: boolean }) => void;
  back: (fallback?: string) => void;
  lessonEndClock: (time: string, duration: number) => string;
};

const TeacherPortalContext = createContext<TeacherPortalValue | null>(null);

export function lessonEndClock(time: string, duration: number): string {
  const [h, m] = time.split(":").map(Number);
  const total = h * 60 + m + duration;
  return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export function TeacherPortalProvider({
  basePath,
  children,
}: {
  basePath: string;
  children: ReactNode;
}) {
  const demo = useDemo();
  const navigate = useNavigate();
  const { data, act } = demo;
  const language: Language = data.language;
  const studentCancelMinutes = rulesForPeriod(data).studentCancelMinutes ?? 0;

  const teacher = useMemo(
    () =>
      data.teachers.find(
        (item) => item.id === (businessMode() ? demo.teacherId : "t1"),
      ) ?? data.teachers[0],
    [data.teachers, demo.teacherId],
  );

  const lessons = useMemo(
    () =>
      data.lessons
        .filter((item) => item.teacherId === teacher?.id)
        .sort((a, b) =>
          `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`),
        ),
    [data.lessons, teacher?.id],
  );

  const students = useMemo(
    () =>
      data.students.filter(
        (item) =>
          item.teacherId === teacher?.id ||
          lessons.some((lesson) => lesson.studentId === item.id),
      ),
    [data.students, teacher?.id, lessons],
  );

  const reports = useMemo(
    () => data.reports.filter((item) => item.teacherId === teacher?.id),
    [data.reports, teacher?.id],
  );

  const feedback = useMemo(
    () =>
      data.feedback.filter(
        (item) =>
          item.teacherId === teacher?.id &&
          !item.autoArchived &&
          (businessMode() ||
            item.status === "已完成" ||
            item.tmResult === "处理成功"),
      ),
    [data.feedback, teacher?.id],
  );

  const studentFeedbacks = useMemo(
    () =>
      (data.studentFeedbacks ?? [])
        .filter((item) => item.teacherId === teacher?.id)
        .slice()
        .sort((a, b) => b.period.localeCompare(a.period) || b.updatedAt.localeCompare(a.updatedAt)),
    [data.studentFeedbacks, teacher?.id],
  );

  const checkIns = useMemo(
    () =>
      (data.teacherCheckIns ?? [])
        .filter((item) => item.teacherId === teacher?.id)
        .sort((a, b) => b.date.localeCompare(a.date)),
    [data.teacherCheckIns, teacher?.id],
  );

  const announcements = useMemo(
    () =>
      (data.announcements ?? [])
        .filter(
          (item) =>
            item.active && (!item.expiresAt || item.expiresAt >= DEMO_TODAY),
        )
        .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)),
    [data.announcements],
  );

  const messages = useMemo(
    () =>
      (data.teacherMessages ?? [])
        .filter((item) => item.teacherId === teacher?.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [data.teacherMessages, teacher?.id],
  );

  const trainingCourses = useMemo(
    () => (data.trainingCourses ?? []).filter((item) => item.active),
    [data.trainingCourses],
  );

  const trainingAttempts = useMemo(
    () =>
      (data.trainingAttempts ?? [])
        .filter((item) => item.teacherId === teacher?.id)
        .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt)),
    [data.trainingAttempts, teacher?.id],
  );

  const pendingLessons = useMemo(
    () =>
      lessons.filter((lesson) => {
        if (!canEditReportInPayPeriod(data, lesson)) return false;
        if (
          lesson.status === "已取消" ||
          isTeacherAbsent(lesson) ||
          isTeacherStudentAbsent(lesson, studentCancelMinutes) ||
          lesson.outcome?.code === "in_teacher_early" ||
          lesson.outcome?.code === "in_teacher_network" ||
          lesson.outcome?.code === "in_teacher_material" ||
          lesson.outcome?.code === "in_both_absent" ||
          lesson.outcome?.code === "post_error_student_notified" ||
          lesson.outcome?.code === "post_error_teacher_notified"
        ) {
          return false;
        }
        const needPhoto = requiresPostClassPhoto(lesson, studentCancelMinutes);
        const existingReport = reports.find((r) => r.lessonId === lesson.id);
        if (needPhoto) {
          return !existingReport?.screenshot;
        }
        return !existingReport;
      }),
    [data, lessons, reports, studentCancelMinutes],
  );

  const unreadCount = useMemo(
    () => messages.filter((item) => !item.readAt).length,
    [messages],
  );

  const checkInStatus = useMemo(
    () =>
      teacher
        ? checkInWindowStatus(data, teacher.id)
        : ({ phase: "no_lesson", date: DEMO_TODAY } as CheckInWindowStatus),
    [data, teacher],
  );

  const to = (path: string) => {
    const normalized = path.startsWith("/") ? path : `/${path}`;
    if (!basePath) return normalized;
    return normalized === "/" ? basePath : `${basePath}${normalized}`;
  };

  const go = (path: string, options?: { replace?: boolean }) => {
    navigate(to(path), options);
    window.scrollTo({ top: 0, behavior: "instant" });
  };

  const back = (fallback = "/") => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      go(fallback, { replace: true });
    }
  };

  const t = (key: TextKey) => (language === "zh" ? zh[key] : en[key]);

  const setLanguage = (lang: Language) => {
    try {
      window.sessionStorage.setItem("ct-h5-login-lang", lang);
    } catch {
      /* ignore storage errors */
    }
    void act({ type: "language.set", language: lang });
  };

  const value: TeacherPortalValue = {
    data,
    act,
    teacher,
    lessons,
    students,
    reports,
    feedback,
    studentFeedbacks,
    checkIns,
    announcements,
    messages,
    trainingCourses,
    trainingAttempts,
    pendingLessons,
    unreadCount,
    checkInStatus,
    studentCancelMinutes,
    language,
    setLanguage,
    t,
    basePath,
    to,
    go,
    back,
    lessonEndClock,
  };

  return (
    <TeacherPortalContext.Provider value={value}>
      {children}
    </TeacherPortalContext.Provider>
  );
}

export function useTeacherPortal() {
  const ctx = useContext(TeacherPortalContext);
  if (!ctx) throw new Error("TeacherPortalProvider is missing");
  return ctx;
}
