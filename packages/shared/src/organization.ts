import {
  isOpsRole,
  isTeacherAccount,
  type Account,
  type CatalogEntry,
  type DemoState,
  type Student,
  type Teacher,
} from "./model";

export function scopeLabel(_catalog: CatalogEntry[], scope: string) {
  return scope;
}

export function tmStudentIds(data: DemoState, tmAccountId: string): Set<string> {
  const managedTeacherIds = new Set(
    data.teachers
      .filter((teacher) => teacher.tmAccountId === tmAccountId)
      .map((teacher) => teacher.id),
  );
  const ids = new Set<string>();
  if (!managedTeacherIds.size) return ids;
  for (const s of data.students) {
    if (s.teacherId && managedTeacherIds.has(s.teacherId)) ids.add(s.id);
  }
  for (const l of data.lessons) {
    if (managedTeacherIds.has(l.teacherId)) ids.add(l.studentId);
  }
  for (const f of data.feedback) {
    if (f.teacherId && managedTeacherIds.has(f.teacherId)) ids.add(f.studentId);
  }
  return ids;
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
  if (account?.roleId === "admin") return true;
  if (account?.roleId === "tm") {
    if (
      student.teacherId &&
      data.teachers.some(
        (t) => t.id === student.teacherId && t.tmAccountId === account.id,
      )
    ) {
      return true;
    }
    return student.id ? tmStudentIds(data, account.id).has(student.id) : false;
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
      account.scope = "直属老师";
      continue;
    }
    account.scope = account.roleId === "admin" || account.scope === "全部" ? "全部" : account.scope === "本队" ? "本队" : "本组";
  }
  for (const role of data.roles) {
    if (role.id === "teacher") {
      role.scope = "本人";
      continue;
    }
    if (role.id === "tm") {
      role.scope = "直属老师";
      continue;
    }
    role.scope = role.id === "admin" ? "全部" : "本组";
  }
  (data.importedBatches ??= []).push(batch);
  return true;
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
