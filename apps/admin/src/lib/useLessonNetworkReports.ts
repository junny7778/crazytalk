import { useQuery } from "@tanstack/react-query";
import { businessMode, businessRequest, useDemo } from "@crazytalk/shared/react";
import {
  CLASSIN_NETWORK_ABNORMAL_THRESHOLD,
  calcThreeTierPercentages,
  formatClassInDevice,
  type Lesson,
  type LessonNetworkReportsResponse,
  type ParticipantNetworkSummary,
} from "@crazytalk/shared";
import {
  getDemoLessonNetworkData,
  isInteractiveDemoMode,
} from "./demoNetworkFixtures";

const demoNetworkOverrides = new Map<string, LessonNetworkReportsResponse>();

export function setDemoLessonNetworkReports(
  lessonId: string,
  response: LessonNetworkReportsResponse | null,
) {
  if (!response) demoNetworkOverrides.delete(lessonId);
  else demoNetworkOverrides.set(lessonId, response);
}

export function clearDemoLessonNetworkReports() {
  demoNetworkOverrides.clear();
}

function buildFallbackParticipant(
  role: "teacher" | "student",
  name: string,
  device: number | undefined,
  firstInTime: string | undefined,
  totalReports: number,
  issueCount: number,
): ParticipantNetworkSummary {
  return {
    role,
    name,
    device,
    deviceLabel: formatClassInDevice(device),
    firstInTime,
    totalReports,
    issueCount,
    poorReportCount: issueCount,
    offlineReportCount: 0,
    status:
      totalReports === 0
        ? "暂无数据"
        : issueCount >= CLASSIN_NETWORK_ABNORMAL_THRESHOLD
          ? "网络异常"
          : "正常",
    percentages: calcThreeTierPercentages(0, 0, 0, 0, 0, 0),
    reports: [],
    abnormalExits: [],
    allExits: [],
  };
}

export function useLessonNetworkReports(
  lesson: Lesson | undefined,
  options: {
    teacherName: string;
    studentName: string;
    enabled?: boolean;
  },
): {
  networkData: LessonNetworkReportsResponse | undefined;
  isLoading: boolean;
  isError: boolean;
} {
  const { accountId, data } = useDemo();
  const online = businessMode();
  const lessonId = lesson?.id ?? "";
  const enabled = Boolean(lessonId) && (options.enabled ?? true);

  const query = useQuery({
    queryKey: [
      "lesson-network-reports",
      accountId,
      lessonId,
      data.revision,
      lesson?.classInNetworkSummary?.updatedAt ?? 0,
    ],
    enabled: online && enabled,
    queryFn: async ({ signal }) =>
      (await businessRequest(
        `/lessons/${encodeURIComponent(lessonId)}/network-reports`,
        "GET",
        undefined,
        signal,
      )) as LessonNetworkReportsResponse,
  });

  if (!online) {
    if (!lesson) {
      return { networkData: undefined, isLoading: false, isError: false };
    }
    const override = demoNetworkOverrides.get(lesson.id);
    if (override) {
      return { networkData: override, isLoading: false, isError: false };
    }
    if (isInteractiveDemoMode() && !lesson.classInNetworkSummary) {
      const demo = getDemoLessonNetworkData(
        lesson,
        options.teacherName,
        options.studentName,
      );
      if (demo) {
        return { networkData: demo, isLoading: false, isError: false };
      }
    }
    const summary = lesson.classInNetworkSummary ?? null;
    const teacherDevice = lesson.classInTeacherDevice ?? summary?.teacherDevice;
    const studentDevice = lesson.classInStudentDevice ?? summary?.studentDevice;
    return {
      networkData: {
        lessonId: lesson.id,
        summary,
        participants: {
          teacher: buildFallbackParticipant(
            "teacher",
            options.teacherName,
            teacherDevice,
            lesson.teacherIn || undefined,
            summary?.teacherReportCount ?? 0,
            summary?.teacherIssueCount ?? 0,
          ),
          student: buildFallbackParticipant(
            "student",
            options.studentName,
            studentDevice,
            lesson.studentIn || undefined,
            summary?.studentReportCount ?? 0,
            summary?.studentIssueCount ?? 0,
          ),
        },
      },
      isLoading: false,
      isError: false,
    };
  }

  return {
    networkData: query.data,
    isLoading: query.isLoading,
    isError: query.isError,
  };
}
