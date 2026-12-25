import {
  isChannelScope,
  isOpsRole,
  isSoaScope,
  isTeacherAccount,
  staffRoles,
  superAdminRole,
  type Account,
  type CatalogEntry,
  type DemoState,
  type Student,
  type Teacher,
} from "./model";

export function scopeLabel(_catalog: CatalogEntry[], scope: string) {
  return scope;
}

export function soStudentIdsFromTeacherIds(
  data: Pick<DemoState, "students" | "lessons" | "feedback">,
  teacherIds: Set<string>,
): Set<string> {
  const ids = new Set<string>();
  if (!teacherIds.size) return ids;
  for (const s of data.students) {
    if (s.teacherId && teacherIds.has(s.teacherId)) ids.add(s.id);
  }
  for (const l of data.lessons) {
    if (teacherIds.has(l.teacherId)) ids.add(l.studentId);
  }
  for (const f of data.feedback) {
    if (f.teacherId && teacherIds.has(f.teacherId)) ids.add(f.studentId);
  }
  return ids;
}

export function soStudentIds(data: DemoState, so: string): Set<string> {
  const targetSo = so.trim();
  if (!targetSo) return new Set();
  const soTeacherIds = new Set(
    data.teachers
      .filter((teacher) => teacher.so === targetSo)
      .map((teacher) => teacher.id),
  );
  return soStudentIdsFromTeacherIds(data, soTeacherIds);
}

export type AccountVisibility = {
  studentIds: Set<string>;
  teacherIds: Set<string>;
  restrictLessonsByTeacher: boolean;
  restrictFeedbackByTeacher: boolean;
  isChannel: boolean;
  isSoa: boolean;
  allowedChannels: Set<string>;
  targetSo: string;
};

export function resolveAccountVisibility(
  data: DemoState,
  account?: Pick<Account, "id" | "roleId" | "scope" | "team" | "group" | "channels" | "so"> | null,
  teacherId?: string,
): AccountVisibility {
  if (teacherId) {
    const teacherStudentIds = new Set(
      data.lessons
        .filter((lesson) => lesson.teacherId === teacherId)
        .map((lesson) => lesson.studentId),
    );
    const studentIds = new Set(
      data.students
        .filter(
          (student) =>
            student.teacherId === teacherId || teacherStudentIds.has(student.id),
        )
        .map((student) => student.id),
    );
    return {
      studentIds,
      teacherIds: new Set([teacherId]),
      restrictLessonsByTeacher: true,
      restrictFeedbackByTeacher: true,
      isChannel: false,
      isSoa: false,
      allowedChannels: new Set(),
      targetSo: "",
    };
  }

  const role = account
    ? data.roles.find((item) => item.id === account.roleId)
    : undefined;

  if (!account || account.roleId === "admin" || account.roleId === "tm") {
    return {
      studentIds: new Set(data.students.map((student) => student.id)),
      teacherIds: new Set(data.teachers.map((teacher) => teacher.id)),
      restrictLessonsByTeacher: false,
      restrictFeedbackByTeacher: false,
      isChannel: false,
      isSoa: false,
      allowedChannels: new Set(),
      targetSo: "",
    };
  }

  if (isChannelScope(account, role)) {
    const allowedChannels = new Set(
      (account.channels ?? []).map((item) => item.trim()).filter(Boolean),
    );
    const studentIds = new Set(
      data.students
        .filter((student) => allowedChannels.has(student.channel))
        .map((student) => student.id),
    );
    const teacherIds = new Set<string>();
    for (const student of data.students) {
      if (studentIds.has(student.id) && student.teacherId) {
        teacherIds.add(student.teacherId);
      }
    }
    for (const lesson of data.lessons) {
      if (
        studentIds.has(lesson.studentId) &&
        lesson.teacherId &&
        lesson.status !== "已取消"
      ) {
        teacherIds.add(lesson.teacherId);
      }
    }
    return {
      studentIds,
      teacherIds,
      restrictLessonsByTeacher: false,
      restrictFeedbackByTeacher: false,
      isChannel: true,
      isSoa: false,
      allowedChannels,
      targetSo: "",
    };
  }

  if (isSoaScope(account, role)) {
    const targetSo = (account.so ?? "").trim();
    const teacherIds = new Set(
      targetSo
        ? data.teachers
            .filter((teacher) => teacher.so === targetSo)
            .map((teacher) => teacher.id)
        : [],
    );
    return {
      studentIds: soStudentIdsFromTeacherIds(data, teacherIds),
      teacherIds,
      restrictLessonsByTeacher: true,
      restrictFeedbackByTeacher: true,
      isChannel: false,
      isSoa: true,
      allowedChannels: new Set(),
      targetSo,
    };
  }

  const effectiveScope = account.scope || role?.scope || "本组";
  const studentIds = new Set(
    data.students
      .filter((student) =>
        studentInScope(data, student, effectiveScope, account as Account),
      )
      .map((student) => student.id),
  );
  const teacherIds =
    effectiveScope === "全部"
      ? new Set(data.teachers.map((teacher) => teacher.id))
      : effectiveScope === "本队" || effectiveScope === "本组"
        ? new Set(
            account.team?.trim()
              ? data.teachers
                  .filter((teacher) => teacher.team === account.team)
                  .map((teacher) => teacher.id)
              : [],
          )
        : new Set<string>();

  return {
    studentIds,
    teacherIds,
    restrictLessonsByTeacher: false,
    restrictFeedbackByTeacher: false,
    isChannel: false,
    isSoa: false,
    allowedChannels: new Set(),
    targetSo: "",
  };
}

export function teacherTeamMatchIssue(
  data: DemoState,
  student: Pick<Student, "owner" | "ownerAccountId" | "roster">,
  teacher: Pick<Teacher, "name" | "team">,
): string | null {
  const studentOrg = studentOrganization(
    data.accounts,
    student.owner,
    student.roster,
    student.ownerAccountId,
  );
  if (studentOrg.team === "待分配") {
    return "该学员所属教务尚未配置所属队伍，请先完善负责教务的所属队伍";
  }
  if (!teacher.team) {
    return `${teacher.name} 尚未配置所属队伍，无法为 ${studentOrg.team} 学员排课`;
  }
  if (teacher.team !== studentOrg.team) {
    return `${teacher.name} 属于 ${teacher.team}，不能为 ${studentOrg.team} 学员排课`;
  }
  return null;
}

export function studentInScope(
  data: DemoState,
  student: Pick<Student, "owner" | "ownerAccountId" | "project" | "channel" | "roster"> & {
    id?: string;
    teacherId?: string;
  },
  scope: string,
  account?: Account,
) {
  if (account?.roleId === "admin" || account?.roleId === "tm") return true;
  const role = account
    ? data.roles.find((item) => item.id === account.roleId)
    : undefined;
  if (scope === "本渠道" || isChannelScope(account, role)) {
    const allowedChannels = new Set(
      (account?.channels ?? []).map((item) => item.trim()).filter(Boolean),
    );
    return allowedChannels.has(student.channel);
  }
  if (scope === "本SO" || isSoaScope(account, role)) {
    const targetSo = (account?.so ?? "").trim();
    if (!targetSo) return false;
    if (
      student.teacherId &&
      data.teachers.some(
        (teacher) => teacher.id === student.teacherId && teacher.so === targetSo,
      )
    ) {
      return true;
    }
    return student.id ? soStudentIds(data, targetSo).has(student.id) : false;
  }
  if (scope === "全部") return true;
  if (scope === "本组" || scope === "本队") {
    const owner = studentOrganization(data.accounts,student.owner,student.roster,student.ownerAccountId);
    if (!owner || !account) return false;
    return scope === "本组"
      ? !!account.team &&
          owner.team === account.team &&
          !!account.group &&
          owner.group === account.group
      : !!account.team && owner.team === account.team;
  }
  return false;
}

export function assignSampleTeams(data: DemoState) {
  const batch = "sample-teams-v3";
  if (data.importedBatches?.includes(batch)) return false;
  for (const [id, name, team, group] of [
    ["u2", "Rita", "A队", "二组"],
    ["u3", "Roma", "B队", "一组"],
  ]) {
    const account = data.accounts.find(a => a.id === id && a.name === name);
    if (!account || (account.team && account.team !== team)) continue;
    account.team ||= team;
    account.group ||= group;
  }
  for (const account of data.accounts) {
    if (isTeacherAccount(account)) {
      account.scope = "本人";
      continue;
    }
    if (account.roleId === "tm") {
      delete account.team;
      delete account.group;
      delete account.channels;
      delete account.so;
      account.scope = "全部";
      continue;
    }
    if (isChannelScope(account)) {
      delete account.team;
      delete account.group;
      delete account.so;
      account.scope = "本渠道";
      continue;
    }
    if (isSoaScope(account)) {
      delete account.team;
      delete account.group;
      delete account.channels;
      account.scope = "本SO";
      continue;
    }
    account.scope =
      account.roleId === "admin" || account.scope === "全部"
        ? "全部"
        : account.scope === "本组"
          ? "本组"
          : "本队";
  }
  for (const role of data.roles) {
    if (role.id === "teacher") {
      role.scope = "本人";
      continue;
    }
    if (role.id === "tm" || role.id === "admin") {
      role.scope = "全部";
      continue;
    }
    if (role.id === "channel") {
      role.scope = "本渠道";
      continue;
    }
    if (role.id === "soa") {
      role.scope = "本SO";
      continue;
    }
    role.scope = "本队";
  }
  (data.importedBatches ??= []).push(batch);
  return true;
}

export function migrateRolesAndScopesV1(data: DemoState): boolean {
  const batch = "roles-cs-tm-soa-channel-v1";
  if (data.importedBatches?.includes(batch)) return false;
  let changed = false;

  for (const role of data.roles) {
    if (role.id === "ops") {
      if (role.name === "教务") {
        role.name = "CS";
        changed = true;
      }
      if (role.scope !== "本队") {
        role.scope = "本队";
        changed = true;
      }
    } else if (role.id === "ops_lead") {
      if (role.name === "教务组长") {
        role.name = "CS组长";
        changed = true;
      }
      if (role.description === "教务统筹、学员服务与超额免扣特批") {
        role.description = "CS 统筹、学员服务与超额免扣特批";
        changed = true;
      }
      if (role.scope !== "本队") {
        role.scope = "本队";
        changed = true;
      }
    } else if (role.id === "tm") {
      if (role.name === "老师管理（TM）" || role.name === "教师管理") {
        role.name = "TM";
        changed = true;
      }
      if (role.scope !== "全部") {
        role.scope = "全部";
        changed = true;
      }
    }
  }

  for (const builtIn of staffRoles()) {
    if (!data.roles.some((r) => r.id === builtIn.id)) {
      data.roles.push({
        ...builtIn,
        permissions: [...builtIn.permissions],
      });
      changed = true;
    }
  }

  for (const account of data.accounts) {
    if (isOpsRole(account.roleId) && account.scope === "本组") {
      account.scope = "本队";
      changed = true;
    } else if (account.roleId === "tm") {
      if (account.team || account.group || account.scope !== "全部") {
        delete account.team;
        delete account.group;
        account.scope = "全部";
        changed = true;
      }
    } else if (account.roleId === "channel") {
      if (account.team || account.group || account.so || account.scope !== "本渠道") {
        delete account.team;
        delete account.group;
        delete account.so;
        account.scope = "本渠道";
        changed = true;
      }
    } else if (account.roleId === "soa") {
      if (account.team || account.group || account.channels || account.scope !== "本SO") {
        delete account.team;
        delete account.group;
        delete account.channels;
        account.scope = "本SO";
        changed = true;
      }
    }
  }

  (data.importedBatches ??= []).push(batch);
  return changed || true;
}

export function migrateTmTeacherAccountPermission(data: DemoState): boolean {
  const batch = "tm-teacher-account-permission-v1";
  if (data.importedBatches?.includes(batch)) return false;
  let changed = false;
  const tmRole = data.roles.find((role) => role.id === "tm");
  if (tmRole && !tmRole.permissions.includes("teacher.account")) {
    tmRole.permissions = [...tmRole.permissions, "teacher.account"];
    changed = true;
  }
  (data.importedBatches ??= []).push(batch);
  return changed || true;
}

export function migratePayrollExportPermissions(data: DemoState): boolean {
  const batch = "payroll-export-permissions-v1";
  if (data.importedBatches?.includes(batch)) return false;
  let changed = false;
  const tmRole = data.roles.find((role) => role.id === "tm");
  if (tmRole) {
    for (const perm of ["payroll.view", "payroll.export", "field.pay_amount"]) {
      if (!tmRole.permissions.includes(perm)) {
        tmRole.permissions = [...tmRole.permissions, perm];
        changed = true;
      }
    }
  }
  const financeRole = data.roles.find((role) => role.id === "finance");
  if (financeRole && !financeRole.permissions.includes("payroll.export")) {
    financeRole.permissions = [...financeRole.permissions, "payroll.export"];
    changed = true;
  }
  (data.importedBatches ??= []).push(batch);
  return changed || true;
}

export function syncSuperAdminRolePermissions(data: DemoState): boolean {
  const adminRole = data.roles.find((role) => role.id === "admin");
  if (!adminRole) return false;
  const full = superAdminRole().permissions;
  const existing = new Set(adminRole.permissions);
  const missing = full.filter((perm) => !existing.has(perm));
  if (!missing.length) return false;
  adminRole.permissions = [...adminRole.permissions, ...missing];
  return true;
}

export function migrateStudentLifecyclePermission(data: DemoState): boolean {
  const batch = "student-lifecycle-permission-v1";
  if (data.importedBatches?.includes(batch)) return false;
  let changed = false;
  for (const role of data.roles) {
    if (
      (role.id === "admin" || role.permissions.includes("student.reschedule")) &&
      !role.permissions.includes("student.lifecycle")
    ) {
      role.permissions = [...role.permissions, "student.lifecycle"];
      changed = true;
    }
  }
  (data.importedBatches ??= []).push(batch);
  return changed || true;
}

const defaultDemoTeacherTeams: Record<string, string> = {
  t1: "B队",
  t2: "A队",
  t3: "A队",
  t4: "B队",
  t5: "A队",
  t6: "A队",
  t7: "B队",
  "demo-tutor-theo": "A队",
};

export function migrateTeacherTeams(data: DemoState) {
  const batch = "sample-teacher-teams-v2";
  if (data.importedBatches?.includes(batch)) return false;
  let changed = false;
  for (const teacher of data.teachers) {
    if (teacher.group) {
      delete teacher.group;
      changed = true;
    }
    if (teacher.team) continue;
    const preset = defaultDemoTeacherTeams[teacher.id];
    if (preset) {
      teacher.team = preset;
      changed = true;
    }
  }
  (data.importedBatches ??= []).push(batch);
  return changed || true;
}

export function studentOrganization(accounts: Account[], owner: string, roster?:Student["roster"], ownerAccountId?: string) {
  if (ownerAccountId) {
    const account = accounts.find(a => a.id === ownerAccountId);
    return { team: account?.team || "待分配", group: account?.group || "待分配" };
  }
  if(roster && (roster.fields["教务"] || "")===owner)return {team:roster.fields["队别"]||"待分配",group:roster.fields["组别"]||"待分配"};
  const matches = accounts.filter(a => a.name === owner);
  const account = matches.length === 1 ? matches[0] : undefined;
  return { team: account?.team || "待分配", group: account?.group || "待分配" };
}

export function organizationView(data: DemoState, params: URLSearchParams) {
  const team = params.get("team"), group = params.get("group");
  if (!team && !group) return data;
  const students = data.students.filter(s => {
    const org = studentOrganization(data.accounts, s.owner, s.roster, s.ownerAccountId);
    return (!team || org.team === team) && (!group || org.group === group);
  });
  const ids = new Set(students.map(s => s.id));
  const lessons = data.lessons.filter(l => ids.has(l.studentId));
  const teacherIds = new Set([...students, ...lessons].map(item => item.teacherId));
  return {...data, students, lessons, feedback: data.feedback.filter(f => ids.has(f.studentId)),
    teachers: data.teachers.filter(t => teacherIds.has(t.id))};
}

export function migrateStudentOwners(data: DemoState) {
  let changed = false;
  for (let i = 0; i < data.students.length; i++) {
    const student = data.students[i];
    if (student.ownerAccountId || !student.owner) continue;
    const candidates = data.accounts.filter(a => isOpsRole(a.roleId) && a.name === student.owner &&
      (!student.roster?.fields["队别"] || a.team === student.roster.fields["队别"]) &&
      (!student.roster?.fields["组别"] || a.group === student.roster.fields["组别"]));
    if (candidates.length !== 1) continue;
    if (!changed) {
      data.students = [...data.students];
      changed = true;
    }
    data.students[i] = { ...student, ownerAccountId: candidates[0].id };
  }
  return changed;
}

export function migrateTeamCatalog(data: DemoState) {
  const batch = "team-catalog-v1";
  if (data.importedBatches?.includes(batch)) return false;
  for (const account of data.accounts) {
    if (!account.team) continue;
    let team = data.catalog.find(c => c.type === "队伍" && c.name === account.team);
    if (!team) {
      team = { id: "team:" + account.team, type: "队伍", name: account.team, detail: "", enabled: true };
      data.catalog.push(team);
    }
    if (account.group && !data.catalog.some(c => c.type === "组别" && c.parentId === team.id && c.name === account.group))
      data.catalog.push({ id: "group:" + JSON.stringify([account.team, account.group]), type: "组别", parentId: team.id, name: account.group, detail: "", enabled: true });
  }
  (data.importedBatches ??= []).push(batch);
  return true;
}

export function migrateProjectChannels(data: DemoState) {
  let changed = false;
  for (const project of data.catalog.filter(c => c.type === "项目")) {
    if (!project.channelIds) {
      project.channelIds = project.parentId ? [project.parentId] : data.catalog
        .filter(c => c.type === "渠道" && data.students.some(s => s.project === project.name && s.channel === c.name)).map(c => c.id);
      changed = true;
    }
    if (project.parentId || project.scopeChannelId) {
      delete project.parentId;
      delete project.scopeChannelId;
      changed = true;
    }
  }
  return changed;
}
