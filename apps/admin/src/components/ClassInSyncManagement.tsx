import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { useSearchParams } from "react-router-dom";
import { formatBeijingDateTime } from "@crazytalk/shared";
import {
  businessMode,
  businessRequest,
  useDemo,
} from "@crazytalk/shared/react";
import { Button, EmptyState, Panel } from "@crazytalk/ui";
import ListPagination, { LIST_PAGE_SIZE, useListPage } from "./ListPagination";
const schema = z.object({
  page: z.number().int().optional(),
  pageSize: z.number().int().optional(),
  totalJobs: z.number().int().optional(),
  totalNotices: z.number().int().optional(),
  unmatchedNoticeCount: z.number().int().optional(),
  jobs: z.array(
    z.object({
      id: z.string(),
      lessonId: z.string(),
      studentId: z.string(),
      createdAt: z.string(),
      operation: z.string(),
      status: z.string(),
      error: z.string(),
      step: z.string(),
      courseId: z.string(),
      attempts: z.number(),
    }),
  ),
  notices: z.array(
    z.object({
      id: z.string(),
      command: z.string(),
      error: z.string(),
      receivedAt: z.string(),
      processedAt: z.string().nullable().optional(),
      courseId: z.string(),
      classId: z.string(),
    }),
  ),
});
const actions: Record<string, string> = {
  create: "排课",
  update: "改期",
  cancel: "取消课程",
  "course.owner": "教务交接",
  "course.student": "更换账号",
  "course.member": "添加成员",
};
const states: Record<string, string> = {
  pending: "处理中",
  processing: "处理中",
  completed: "成功",
  failed: "失败",
  uncertain: "未能确认结果",
  blocked: "未完成",
  superseded: "已被后续操作替代",
};
export default function ClassInSyncManagement({
  connected,
}: {
  connected: boolean;
}) {
  const { data, can, accountId } = useDemo();
  const [params, setParams] = useSearchParams();
  const target = params.get("lesson") || "";
  const [serverPage, setServerPage] = useState(1);
  const online = businessMode();
  const query = useQuery({
    queryKey: ["classin-logs", accountId, serverPage, target],
    enabled: online && can("lesson.view"),
    queryFn: async () =>
      schema.parse(
        await businessRequest(
          `/classin-classes/logs?page=${serverPage}&pageSize=${LIST_PAGE_SIZE}${
            target ? `&lessonId=${encodeURIComponent(target)}` : ""
          }`,
        ),
      ),
    refetchInterval: (q) =>
      (q.state.data?.jobs ?? []).some(
        (j) => j.status === "pending" || j.status === "processing",
      )
        ? 5000
        : false,
  });
  const jobs = (query.data?.jobs ?? [])
    .filter((j) => !target || j.lessonId === target)
    .map((j) => ({
      id: j.id,
      time: j.createdAt,
      object: data.students.find((s) => s.id === j.studentId)?.name || "课程",
      action: actions[j.operation] || j.operation,
      result: states[j.status] || j.status,
      reason: j.error,
      detail: `任务 ${j.id} · 班级 ${j.courseId || "—"} · 步骤 ${j.step || "—"} · 尝试 ${j.attempts}`,
    }));
  const notices = target
    ? []
    : (query.data?.notices ?? []).map((n) => ({
        id: n.id,
        time: n.receivedAt,
        object: n.courseId ? `班级 ${n.courseId}` : "外部通知",
        action: "接收通知",
        result: n.error.includes("超过 24 小时")
          ? "未匹配已超时"
          : n.error.includes("待关联")
            ? "待关联"
            : n.error
              ? "异常"
              : "已接收",
        reason: n.error,
        detail: `${n.command} · 课堂 ${n.classId || "—"}`,
      }));
  const demo = online
    ? []
    : data.lessons
        .filter((l) => !target || l.id === target)
        .map((l) => ({
          id: l.id,
          time: `${l.date} ${l.time}`,
          object:
            data.students.find((s) => s.id === l.studentId)?.name || "课程",
          action: "课程同步",
          result: l.sync,
          reason: l.syncReason,
          detail: "演示数据",
        }));
  const rows = [...jobs, ...notices, ...demo].sort((a, b) =>
    b.time.localeCompare(a.time),
  );
  const page = useListPage(online ? [] : rows);
  const visibleRows = online ? rows.slice(0, LIST_PAGE_SIZE) : page.rows;
  const serverTotal = Math.max(
    query.data?.totalJobs ?? 0,
    target ? 0 : (query.data?.totalNotices ?? 0),
    rows.length,
  );
  return (
    <Panel title="同步日志">
      {!can("lesson.view") ? (
        <p>当前账号没有课程查看权限。</p>
      ) : (
        <>
          {!connected && <p role="status">ClassIn 尚未连接。</p>}
          {query.error && (
            <p role="alert">日志读取失败：{query.error.message}</p>
          )}
          {(query.data?.unmatchedNoticeCount ?? 0) > 0 && (
            <p role="alert">
              存在 {query.data?.unmatchedNoticeCount} 条未关联到本系统课节/班级的 ClassIn 回调（超过 24 小时将自动停止重试），请核对机构回调地址或课节映射。
            </p>
          )}
          {target && (
            <Button
              size="sm"
              onClick={() => {
                setServerPage(1);
                const next = new URLSearchParams(params);
                next.delete("lesson");
                setParams(next);
              }}
            >
              查看全部同步日志
            </Button>
          )}
          <div className="table-wrap">
            <table className="classin-log-table">
              <colgroup>
                <col style={{ width: 180 }} />
                <col style={{ width: 120 }} />
                <col style={{ width: 100 }} />
                <col style={{ width: 100 }} />
                <col style={{ width: 160 }} />
                <col />
              </colgroup>
              <thead>
                <tr>
                  <th>时间</th>
                  <th>对象</th>
                  <th>操作</th>
                  <th>结果</th>
                  <th>原因</th>
                  <th>详情</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => (
                  <tr key={row.id}>
                    <td>{formatBeijingDateTime(row.time)}</td>
                    <td>{row.object}</td>
                    <td>{row.action}</td>
                    <td>{row.result}</td>
                    <td>{row.reason || "—"}</td>
                    <td>{row.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!rows.length && !query.isLoading && (
            <EmptyState title="暂无同步日志" />
          )}
          <ListPagination
            total={online ? serverTotal : rows.length}
            page={online ? serverPage : page.page}
            onChange={online ? setServerPage : page.setPage}
          />
        </>
      )}
    </Panel>
  );
}
