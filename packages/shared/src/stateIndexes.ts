import type {
  CatalogEntry,
  CreditEntry,
  DemoState,
  Feedback,
  Lesson,
  Report,
  Student,
  Teacher,
} from "./model";

export type Order = NonNullable<DemoState["orders"]>[number];

export type StateIndexes = {
  studentsById: Map<string, Student>;
  teachersById: Map<string, Teacher>;
  teachersByName: Map<string, Teacher>;
  lessonsById: Map<string, Lesson>;
  lessonsByStudentId: Map<string, Lesson[]>;
  lessonsByTeacherId: Map<string, Lesson[]>;
  lessonsByDate: Map<string, Lesson[]>;
  ordersById: Map<string, Order>;
  ordersByStudentId: Map<string, Order[]>;
  creditsByStudentId: Map<string, CreditEntry[]>;
  creditsByOrderId: Map<string, CreditEntry[]>;
  reportsByLessonId: Map<string, Report>;
  reportsByStudentId: Map<string, Report[]>;
  feedbackByStudentId: Map<string, Feedback[]>;
  feedbackByTeacherId: Map<string, Feedback[]>;
  feedbackByLessonId: Map<string, Feedback[]>;
  catalogById: Map<string, CatalogEntry>;
};

const studentMapCache = new WeakMap<Student[], { len: number; map: Map<string, Student> }>();
const teacherMapCache = new WeakMap<
  Teacher[],
  { len: number; byId: Map<string, Teacher>; byName: Map<string, Teacher> }
>();
const lessonMapCache = new WeakMap<
  Lesson[],
  {
    len: number;
    byId: Map<string, Lesson>;
    byStudentId: Map<string, Lesson[]>;
    byTeacherId: Map<string, Lesson[]>;
    byDate: Map<string, Lesson[]>;
  }
>();
const orderMapCache = new WeakMap<
  Order[],
  { len: number; byId: Map<string, Order>; byStudentId: Map<string, Order[]> }
>();
const creditMapCache = new WeakMap<
  CreditEntry[],
  { len: number; byStudentId: Map<string, CreditEntry[]>; byOrderId: Map<string, CreditEntry[]> }
>();
const reportMapCache = new WeakMap<
  Report[],
  { len: number; byLessonId: Map<string, Report>; byStudentId: Map<string, Report[]> }
>();
const feedbackMapCache = new WeakMap<
  Feedback[],
  {
    len: number;
    byStudentId: Map<string, Feedback[]>;
    byTeacherId: Map<string, Feedback[]>;
    byLessonId: Map<string, Feedback[]>;
  }
>();
const catalogMapCache = new WeakMap<CatalogEntry[], { len: number; map: Map<string, CatalogEntry> }>();
const EMPTY_ORDERS: Order[] = [];

function pushMap<K, V>(map: Map<K, V[]>, key: K, item: V) {
  let list = map.get(key);
  if (!list) {
    list = [];
    map.set(key, list);
  }
  list.push(item);
}

/**
 * Returns derived O(1) lookup maps cached per immutable collection array reference & length,
 * so incremental delta updates only rebuild maps for collections whose reference changed.
 */
export function getStateIndexes(data: DemoState): StateIndexes {
  let studentCache = studentMapCache.get(data.students);
  if (!studentCache || studentCache.len !== data.students.length) {
    studentCache = {
      len: data.students.length,
      map: new Map(data.students.map((s) => [s.id, s])),
    };
    studentMapCache.set(data.students, studentCache);
  }

  let teacherMaps = teacherMapCache.get(data.teachers);
  if (!teacherMaps || teacherMaps.len !== data.teachers.length) {
    const byId = new Map<string, Teacher>();
    const byName = new Map<string, Teacher>();
    for (const t of data.teachers) {
      byId.set(t.id, t);
      if (!byName.has(t.name)) byName.set(t.name, t);
    }
    teacherMaps = { len: data.teachers.length, byId, byName };
    teacherMapCache.set(data.teachers, teacherMaps);
  }

  let lessonMaps = lessonMapCache.get(data.lessons);
  if (!lessonMaps || lessonMaps.len !== data.lessons.length) {
    const byId = new Map<string, Lesson>();
    const byStudentId = new Map<string, Lesson[]>();
    const byTeacherId = new Map<string, Lesson[]>();
    const byDate = new Map<string, Lesson[]>();
    for (const l of data.lessons) {
      byId.set(l.id, l);
      pushMap(byStudentId, l.studentId, l);
      pushMap(byTeacherId, l.teacherId, l);
      pushMap(byDate, l.date, l);
      if (l.classInPreviousSlot && l.classInPreviousSlot.date !== l.date) {
        pushMap(byDate, l.classInPreviousSlot.date, l);
      }
    }
    lessonMaps = { len: data.lessons.length, byId, byStudentId, byTeacherId, byDate };
    lessonMapCache.set(data.lessons, lessonMaps);
  }

  const ordersArr = data.orders ?? EMPTY_ORDERS;
  let orderMaps = orderMapCache.get(ordersArr);
  if (!orderMaps || orderMaps.len !== ordersArr.length) {
    const byId = new Map<string, Order>();
    const byStudentId = new Map<string, Order[]>();
    for (const o of ordersArr) {
      byId.set(o.id, o);
      for (const sid of o.studentIds) {
        pushMap(byStudentId, sid, o);
      }
    }
    orderMaps = { len: ordersArr.length, byId, byStudentId };
    orderMapCache.set(ordersArr, orderMaps);
  }

  let creditMaps = creditMapCache.get(data.credits);
  if (!creditMaps || creditMaps.len !== data.credits.length) {
    const byStudentId = new Map<string, CreditEntry[]>();
    const byOrderId = new Map<string, CreditEntry[]>();
    for (const c of data.credits) {
      pushMap(byStudentId, c.studentId, c);
      if (c.orderId) pushMap(byOrderId, c.orderId, c);
    }
    creditMaps = { len: data.credits.length, byStudentId, byOrderId };
    creditMapCache.set(data.credits, creditMaps);
  }

  let reportMaps = reportMapCache.get(data.reports);
  if (!reportMaps || reportMaps.len !== data.reports.length) {
    const byLessonId = new Map<string, Report>();
    const byStudentId = new Map<string, Report[]>();
    for (const r of data.reports) {
      byLessonId.set(r.lessonId, r);
      pushMap(byStudentId, r.studentId, r);
    }
    reportMaps = { len: data.reports.length, byLessonId, byStudentId };
    reportMapCache.set(data.reports, reportMaps);
  }

  let feedbackMaps = feedbackMapCache.get(data.feedback);
  if (!feedbackMaps || feedbackMaps.len !== data.feedback.length) {
    const byStudentId = new Map<string, Feedback[]>();
    const byTeacherId = new Map<string, Feedback[]>();
    const byLessonId = new Map<string, Feedback[]>();
    for (const f of data.feedback) {
      pushMap(byStudentId, f.studentId, f);
      pushMap(byTeacherId, f.teacherId, f);
      if (f.lessonId) pushMap(byLessonId, f.lessonId, f);
    }
    feedbackMaps = { len: data.feedback.length, byStudentId, byTeacherId, byLessonId };
    feedbackMapCache.set(data.feedback, feedbackMaps);
  }

  let catalogCache = catalogMapCache.get(data.catalog);
  if (!catalogCache || catalogCache.len !== data.catalog.length) {
    catalogCache = {
      len: data.catalog.length,
      map: new Map(data.catalog.map((c) => [c.id, c])),
    };
    catalogMapCache.set(data.catalog, catalogCache);
  }

  return {
    studentsById: studentCache.map,
    teachersById: teacherMaps.byId,
    teachersByName: teacherMaps.byName,
    lessonsById: lessonMaps.byId,
    lessonsByStudentId: lessonMaps.byStudentId,
    lessonsByTeacherId: lessonMaps.byTeacherId,
    lessonsByDate: lessonMaps.byDate,
    ordersById: orderMaps.byId,
    ordersByStudentId: orderMaps.byStudentId,
    creditsByStudentId: creditMaps.byStudentId,
    creditsByOrderId: creditMaps.byOrderId,
    reportsByLessonId: reportMaps.byLessonId,
    reportsByStudentId: reportMaps.byStudentId,
    feedbackByStudentId: feedbackMaps.byStudentId,
    feedbackByTeacherId: feedbackMaps.byTeacherId,
    feedbackByLessonId: feedbackMaps.byLessonId,
    catalogById: catalogCache.map,
  };
}
