import { z } from "zod";
import { database, lockBusiness, readState, runBusinessTransaction, writeState } from "../src/store";
import { parseClassInNetPayload, summarizeNetworkReports } from "../../../packages/shared/src/classInNetwork";

const basePayloadSchema = z.object({
  Cmd: z.union([z.string(), z.number()]),
  CourseID: z.coerce.string(),
  ClassID: z.coerce.string(),
  ActionTime: z.coerce.number().optional(),
}).passthrough();

async function main() {
  const webhooks = await database.classInWebhook.findMany({
    where: { command: { in: ["Net", "67371111", "67371107", "Attendance"] } },
    orderBy: { receivedAt: "asc" },
  });
  console.log(`Found ${webhooks.length} candidate ClassIn webhook rows.`);

  const mappings = await database.classInLesson.findMany();
  const mappingByKey = new Map(
    mappings
      .filter((m) => m.courseId && m.classId)
      .map((m) => [`${m.courseId}:${m.classId}`, m]),
  );

  let upsertedReports = 0;
  let upsertedExits = 0;
  const touchedLessonIds = new Set<string>();
  const deviceByLesson = new Map<string, { teacherDevice?: number; studentDevice?: number }>();

  for (const row of webhooks) {
    const parsedBase = basePayloadSchema.safeParse(row.payload);
    if (!parsedBase.success) continue;
    const payload = parsedBase.data;
    const mapping = mappingByKey.get(`${payload.CourseID}:${payload.ClassID}`);
    if (!mapping) continue;
    const cmd = String(payload.Cmd);

    if (cmd === "67371107") {
      const entry = z.object({
        UID: z.coerce.string(),
        Identity: z.number(),
        Device: z.coerce.number().int().optional(),
      }).safeParse(row.payload);
      if (!entry.success || entry.data.Device === undefined) continue;
      const cur = deviceByLesson.get(mapping.lessonId) ?? {};
      if (entry.data.Identity === 3 && entry.data.UID === mapping.teacherUid) {
        cur.teacherDevice = entry.data.Device;
      } else if (entry.data.Identity === 1 && entry.data.UID === mapping.studentUid) {
        cur.studentDevice = entry.data.Device;
      }
      deviceByLesson.set(mapping.lessonId, cur);
      touchedLessonIds.add(mapping.lessonId);
    } else if (cmd === "Attendance") {
      const summary = z.object({
        Data: z.array(z.object({
          Uid: z.coerce.string(),
          FirstInDevice: z.coerce.number().int().optional(),
        })),
      }).safeParse(row.payload);
      if (!summary.success) continue;
      const cur = deviceByLesson.get(mapping.lessonId) ?? {};
      for (const m of summary.data.Data) {
        if (m.FirstInDevice === undefined) continue;
        if (m.Uid === mapping.teacherUid) cur.teacherDevice = m.FirstInDevice;
        if (m.Uid === mapping.studentUid) cur.studentDevice = m.FirstInDevice;
      }
      deviceByLesson.set(mapping.lessonId, cur);
      touchedLessonIds.add(mapping.lessonId);
    } else if (cmd === "67371111") {
      const exit = z.object({
        UID: z.coerce.string(),
        ClientID: z.coerce.number().int().optional(),
        Reason: z.coerce.number().int(),
        ActionTime: z.coerce.number(),
      }).safeParse(row.payload);
      if (!exit.success) continue;
      const role =
        exit.data.UID === mapping.teacherUid
          ? "teacher"
          : exit.data.UID === mapping.studentUid
            ? "student"
            : null;
      if (!role) continue;
      await database.classInClassroomExit.upsert({
        where: { id: row.id },
        create: {
          id: row.id,
          lessonId: mapping.lessonId,
          courseId: payload.CourseID,
          classId: payload.ClassID,
          uid: exit.data.UID,
          role,
          clientId: exit.data.ClientID ?? 0,
          actionTime: exit.data.ActionTime,
          reason: exit.data.Reason,
        },
        update: {
          clientId: exit.data.ClientID ?? 0,
          actionTime: exit.data.ActionTime,
          reason: exit.data.Reason,
        },
      });
      upsertedExits += 1;
      touchedLessonIds.add(mapping.lessonId);
    } else if (cmd === "Net") {
      const net = z.object({
        UID: z.coerce.string(),
        ActionTime: z.coerce.number().optional(),
        Data: z.record(z.unknown()),
      }).safeParse(row.payload);
      if (!net.success) continue;
      const role =
        net.data.UID === mapping.teacherUid
          ? "teacher"
          : net.data.UID === mapping.studentUid
            ? "student"
            : null;
      if (!role) continue;
      const parsedNet = parseClassInNetPayload(
        net.data.Data,
        net.data.ActionTime ?? payload.ActionTime ?? Math.floor(row.receivedAt.getTime() / 1000),
      );
      const reportData = {
        id: row.id,
        lessonId: mapping.lessonId,
        courseId: payload.CourseID,
        classId: payload.ClassID,
        uid: net.data.UID,
        role,
        ...parsedNet,
      };
      await database.classInNetworkReport.upsert({
        where: { id: row.id },
        create: reportData,
        update: reportData,
      });
      upsertedReports += 1;
      touchedLessonIds.add(mapping.lessonId);
    }
  }

  let updatedLessons = 0;
  if (touchedLessonIds.size > 0) {
    await runBusinessTransaction(async (tx) => {
      await lockBusiness(tx);
      const before = await readState(tx);
      const reports = await tx.classInNetworkReport.findMany({
        where: { lessonId: { in: Array.from(touchedLessonIds) } },
      });
      const exits = await tx.classInClassroomExit.findMany({
        where: { lessonId: { in: Array.from(touchedLessonIds) } },
      });

      const reportsByLesson = new Map<string, typeof reports>();
      for (const r of reports) {
        const list = reportsByLesson.get(r.lessonId) ?? [];
        list.push(r);
        reportsByLesson.set(r.lessonId, list);
      }
      const exitsByLesson = new Map<string, typeof exits>();
      for (const e of exits) {
        const list = exitsByLesson.get(e.lessonId) ?? [];
        list.push(e);
        exitsByLesson.set(e.lessonId, list);
      }

      const nextLessons = before.lessons.map((lesson) => {
        if (!touchedLessonIds.has(lesson.id)) return lesson;
        const dev = deviceByLesson.get(lesson.id);
        const teacherDevice = dev?.teacherDevice ?? lesson.classInTeacherDevice;
        const studentDevice = dev?.studentDevice ?? lesson.classInStudentDevice;
        const lessonReports = reportsByLesson.get(lesson.id) ?? [];
        const lessonExits = exitsByLesson.get(lesson.id) ?? [];
        const summary = summarizeNetworkReports(lessonReports, lessonExits, {
          teacherDevice,
          studentDevice,
        });
        updatedLessons += 1;
        return {
          ...lesson,
          ...(teacherDevice !== undefined ? { classInTeacherDevice: teacherDevice } : {}),
          ...(studentDevice !== undefined ? { classInStudentDevice: studentDevice } : {}),
          ...(summary ? { classInNetworkSummary: summary } : {}),
        };
      });

      await writeState(tx, { ...before, lessons: nextLessons }, before);
    }, { timeout: 30000 });
  }

  console.log(
    `Backfill complete: ${upsertedReports} Net reports, ${upsertedExits} exit rows, ${updatedLessons} lessons updated.`,
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await database.$disconnect();
  });
