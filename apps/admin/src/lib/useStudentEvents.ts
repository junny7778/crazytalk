import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { businessMode, businessRequest, useDemo } from "@crazytalk/shared/react";
import type { DemoState } from "@crazytalk/shared";

type EventRow = DemoState["events"][number];

type UseStudentEventsOptions = {
  pageSize?: number;
  relatedType?: string;
  relatedId?: string;
  enabled?: boolean;
};

/**
 * Loads audit/activity events for a single student via `/api/students/:id/events`
 * in business mode, or filters in-memory `data.events` in demo/unit-test mode.
 */
export function useStudentEvents(
  studentId: string,
  options: UseStudentEventsOptions = {},
): { events: EventRow[]; total: number; isLoading: boolean } {
  const { data, accountId } = useDemo();
  const online = businessMode();
  const pageSize = options.pageSize ?? 200;
  const enabled = (options.enabled ?? true) && Boolean(studentId);

  const query = useQuery({
    queryKey: [
      "student-events",
      accountId,
      studentId,
      data.revision,
      pageSize,
      options.relatedType ?? "",
      options.relatedId ?? "",
    ],
    enabled: online && enabled,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({
        page: "1",
        pageSize: String(pageSize),
      });
      if (options.relatedType) params.set("relatedType", options.relatedType);
      if (options.relatedId) params.set("relatedId", options.relatedId);
      return (await businessRequest(
        `/students/${encodeURIComponent(studentId)}/events?${params.toString()}`,
        "GET",
        undefined,
        signal,
      )) as { total: number; items: EventRow[] };
    },
  });

  const demoEvents = useMemo(() => {
    if (online || !enabled) return [];
    return data.events.filter((item) => {
      if (item.studentId !== studentId) return false;
      if (options.relatedType && item.relatedType !== options.relatedType) return false;
      if (options.relatedId && item.relatedId !== options.relatedId) return false;
      return true;
    });
  }, [online, enabled, data.events, studentId, options.relatedType, options.relatedId]);

  if (!online) {
    return { events: demoEvents, total: demoEvents.length, isLoading: false };
  }
  return {
    events: query.data?.items ?? [],
    total: query.data?.total ?? 0,
    isLoading: query.isLoading,
  };
}
