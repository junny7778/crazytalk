import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  Film,
  Plus,
  Trash2,
  Upload,
} from "lucide-react";
import { businessHeaders, businessMode } from "@crazytalk/shared/react";
import type { TrainingMaterial, TrainingQuestion } from "@crazytalk/shared";
import {
  Button,
  Field,
  Modal,
  Select,
  useToast,
} from "@crazytalk/ui";
import { useBusinessAction } from "../pages/operations/common";
import {
  formatTrainingFileSize,
  TRAINING_FILE_ACCEPT,
  validateTrainingFile,
} from "../lib/trainingMedia";
import "./training-course-modal.css";

export interface TrainingCourseDraft {
  id?: string;
  title: string;
  summary: string;
  required: boolean;
  passScore: number;
  active: boolean;
  materials: TrainingMaterial[];
  questions: TrainingQuestion[];
}

const OPTION_LETTERS = "ABCDEFGHIJ";

function letterForIndex(idx: number): string {
  return OPTION_LETTERS[idx] ?? String(idx + 1);
}

function makeQuestionId(): string {
  return `q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function makeMaterialId(): string {
  return `mat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function createEmptyQuestion(multi: boolean): TrainingQuestion {
  return multi
    ? {
        id: makeQuestionId(),
        prompt: "",
        options: ["", "", ""],
        answerIndices: [0, 1],
        multi: true,
      }
    : {
        id: makeQuestionId(),
        prompt: "",
        options: ["", ""],
        answerIndices: [0],
        multi: false,
      };
}

function validateQuestions(
  questions: TrainingQuestion[],
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const q of questions) {
    if (!q.prompt.trim()) {
      errors[q.id] = "请填写题干内容";
      continue;
    }
    const trimmed = q.options.map((opt) => opt.trim());
    if (trimmed.length < 2 || trimmed.some((opt) => !opt)) {
      errors[q.id] = "请填写完整选项内容（至少 2 个非空选项）";
      continue;
    }
    const validAnswers = q.answerIndices.filter(
      (idx) => idx >= 0 && idx < trimmed.length,
    );
    if (validAnswers.length === 0) {
      errors[q.id] = "请至少勾选 1 个正确答案";
      continue;
    }
    if (!q.multi && validAnswers.length !== 1) {
      errors[q.id] = "单选题只能设置 1 个正确答案";
    }
  }
  return errors;
}

export function TrainingCourseModal({
  draft,
  onClose,
  onSaved,
}: {
  draft: TrainingCourseDraft | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const run = useBusinessAction();
  const toast = useToast();
  const dragDepthRef = useRef(0);

  const [form, setForm] = useState<TrainingCourseDraft | null>(null);
  const [step, setStep] = useState<1 | 2>(1);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [materialError, setMaterialError] = useState<string | null>(null);
  const [questionErrors, setQuestionErrors] = useState<Record<string, string>>(
    {},
  );
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!draft) {
      setForm(null);
      return;
    }
    const cloned = structuredClone(draft);
    setForm(cloned);
    setStep(1);
    setMaterialError(null);
    setQuestionErrors({});
    setDragging(false);
    const nextExpanded: Record<string, boolean> = {};
    if (cloned.questions.length <= 4) {
      for (const q of cloned.questions) nextExpanded[q.id] = true;
    } else if (cloned.questions[0]) {
      nextExpanded[cloned.questions[0].id] = true;
    }
    setExpandedIds(nextExpanded);
  }, [draft]);

  async function processFiles(files: FileList | File[]) {
    if (!form) return;
    const list = Array.from(files);
    if (!list.length) return;
    setMaterialError(null);

    for (const file of list) {
      const checked = validateTrainingFile(file);
      if (!checked.ok) {
        setMaterialError(checked.error);
        toast(checked.error);
        continue;
      }

      const sizeText = formatTrainingFileSize(file.size);
      if (businessMode()) {
        setUploadingFile(true);
        try {
          const res = await fetch("/api/files/raw?scope=training", {
            method: "POST",
            credentials: "same-origin",
            headers: {
              ...businessHeaders(),
              "Content-Type": checked.mime,
            },
            body: file,
          });
          if (!res.ok) {
            const payload = (await res.json().catch(() => null)) as
              | { message?: string | string[] }
              | null;
            const serverMsg = Array.isArray(payload?.message)
              ? payload.message[0]
              : payload?.message;
            throw new Error(serverMsg || "附件上传失败");
          }
          const { url } = (await res.json()) as { url: string };
          const newMat: TrainingMaterial = {
            id: makeMaterialId(),
            kind: checked.kind,
            title: file.name,
            url,
            sizeText,
          };
          setForm((curr) =>
            curr ? { ...curr, materials: [...curr.materials, newMat] } : curr,
          );
        } catch (cause) {
          const msg = cause instanceof Error ? cause.message : "附件上传失败";
          setMaterialError(msg);
          toast(msg);
        } finally {
          setUploadingFile(false);
        }
      } else {
        const newMat: TrainingMaterial = {
          id: makeMaterialId(),
          kind: checked.kind,
          title: file.name,
          url: `#demo-${file.name}`,
          sizeText,
        };
        setForm((curr) =>
          curr ? { ...curr, materials: [...curr.materials, newMat] } : curr,
        );
      }
    }
  }

  function handleFileInput(e: ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (files?.length) {
      void processFiles(files);
    }
    e.target.value = "";
  }

  function handleDragEnter(e: DragEvent<HTMLElement>) {
    e.preventDefault();
    dragDepthRef.current += 1;
    setDragging(true);
  }

  function handleDragLeave(e: DragEvent<HTMLElement>) {
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragging(false);
  }

  function handleDragOver(e: DragEvent<HTMLElement>) {
    e.preventDefault();
  }

  function handleDrop(e: DragEvent<HTMLElement>) {
    e.preventDefault();
    dragDepthRef.current = 0;
    setDragging(false);
    if (e.dataTransfer.files?.length) {
      void processFiles(e.dataTransfer.files);
    }
  }

  function moveMaterial(index: number, delta: -1 | 1) {
    if (!form) return;
    const target = index + delta;
    if (target < 0 || target >= form.materials.length) return;
    const next = [...form.materials];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    setForm({ ...form, materials: next });
  }

  function addQuestion(multi: boolean) {
    if (!form) return;
    const created = createEmptyQuestion(multi);
    setForm({ ...form, questions: [...form.questions, created] });
    setExpandedIds((prev) => ({ ...prev, [created.id]: true }));
  }

  function updateQuestion(
    qId: string,
    updater: (prev: TrainingQuestion) => TrainingQuestion,
  ) {
    if (!form) return;
    setForm({
      ...form,
      questions: form.questions.map((q) => (q.id === qId ? updater(q) : q)),
    });
    setQuestionErrors((prev) => {
      if (!prev[qId]) return prev;
      const next = { ...prev };
      delete next[qId];
      return next;
    });
  }

  function switchQuestionType(qId: string, multi: boolean) {
    updateQuestion(qId, (q) => {
      if (q.multi === multi) return q;
      const nextAnswers = multi
        ? q.answerIndices.length
          ? q.answerIndices
          : [0]
        : [q.answerIndices[0] ?? 0];
      return {
        ...q,
        multi,
        answerIndices: nextAnswers,
      };
    });
  }

  function toggleAnswer(qId: string, optIndex: number) {
    updateQuestion(qId, (q) => {
      if (!q.multi) {
        return { ...q, answerIndices: [optIndex] };
      }
      const exists = q.answerIndices.includes(optIndex);
      const next = exists
        ? q.answerIndices.filter((idx) => idx !== optIndex)
        : [...q.answerIndices, optIndex].sort((a, b) => a - b);
      return { ...q, answerIndices: next };
    });
  }

  function addOption(qId: string) {
    updateQuestion(qId, (q) => {
      if (q.options.length >= 10) return q;
      return { ...q, options: [...q.options, ""] };
    });
  }

  function removeOption(qId: string, optIndex: number) {
    updateQuestion(qId, (q) => {
      if (q.options.length <= 2) return q;
      const nextOptions = q.options.filter((_, idx) => idx !== optIndex);
      const remapped = q.answerIndices
        .filter((ans) => ans !== optIndex)
        .map((ans) => (ans > optIndex ? ans - 1 : ans));
      return {
        ...q,
        options: nextOptions,
        answerIndices:
          remapped.length > 0 ? remapped : q.multi ? [] : [0],
      };
    });
  }

  function moveQuestion(index: number, delta: -1 | 1) {
    if (!form) return;
    const target = index + delta;
    if (target < 0 || target >= form.questions.length) return;
    const next = [...form.questions];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    setForm({ ...form, questions: next });
  }

  function duplicateQuestion(index: number) {
    if (!form) return;
    const source = form.questions[index];
    if (!source) return;
    const copy: TrainingQuestion = {
      ...structuredClone(source),
      id: makeQuestionId(),
    };
    const next = [...form.questions];
    next.splice(index + 1, 0, copy);
    setForm({ ...form, questions: next });
    setExpandedIds((prev) => ({ ...prev, [copy.id]: true }));
  }

  function removeQuestion(qId: string) {
    if (!form) return;
    setForm({
      ...form,
      questions: form.questions.filter((q) => q.id !== qId),
    });
    setQuestionErrors((prev) => {
      if (!prev[qId]) return prev;
      const next = { ...prev };
      delete next[qId];
      return next;
    });
  }

  function setAllExpanded(expanded: boolean) {
    if (!form) return;
    const next: Record<string, boolean> = {};
    for (const q of form.questions) next[q.id] = expanded;
    setExpandedIds(next);
  }

  function goToStep(target: 1 | 2) {
    if (!form) return;
    if (target === 2 && !form.title.trim()) {
      toast("请先填写课程名称");
      return;
    }
    setStep(target);
  }

  async function handleSave() {
    if (!form || saving || uploadingFile) return;
    if (!form.title.trim()) {
      setStep(1);
      toast("请填写课程名称");
      return;
    }
    const passScore = Number.isFinite(form.passScore)
      ? Math.min(100, Math.max(0, Math.round(form.passScore)))
      : 80;

    const qErrors = validateQuestions(form.questions);
    if (Object.keys(qErrors).length > 0) {
      setQuestionErrors(qErrors);
      setStep(2);
      setExpandedIds((prev) => {
        const next = { ...prev };
        for (const id of Object.keys(qErrors)) next[id] = true;
        return next;
      });
      toast(Object.values(qErrors)[0]);
      return;
    }

    const normalizedQuestions: TrainingQuestion[] = form.questions.map((q) => {
      const options = q.options.map((opt) => opt.trim());
      const answers = [...new Set(q.answerIndices)]
        .filter((idx) => idx >= 0 && idx < options.length)
        .sort((a, b) => a - b);
      return {
        ...q,
        prompt: q.prompt.trim(),
        options,
        answerIndices: q.multi ? answers : [answers[0] ?? 0],
      };
    });

    setSaving(true);
    try {
      await run(
        {
          type: "trainingCourse.save",
          course: {
            ...(form.id ? { id: form.id } : {}),
            title: form.title.trim(),
            summary: form.summary.trim(),
            required: form.required,
            passScore,
            active: form.active,
            materials: form.materials,
            questions: normalizedQuestions,
          },
        },
        () => {
          toast("培训课程已保存");
          onSaved();
        },
      );
    } finally {
      setSaving(false);
    }
  }

  const canAdvance = Boolean(form?.title.trim()) && !uploadingFile && !saving;
  const allExpanded =
    Boolean(form?.questions.length) &&
    form!.questions.every((q) => expandedIds[q.id]);

  const footer = form ? (
    step === 1 ? (
      <div className="tkm-footer">
        <span className="tkm-hint">
          {form.questions.length > 0
            ? `已配置 ${form.questions.length} 道测验题`
            : "上传资料后可继续配置测验题目"}
        </span>
        <div className="tkm-footer-group">
          <Button onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button disabled={!canAdvance} onClick={handleSave}>
            保存培训课程
          </Button>
          <Button
            variant="primary"
            disabled={!canAdvance}
            onClick={() => goToStep(2)}
          >
            下一步：编辑题目
          </Button>
        </div>
      </div>
    ) : (
      <div className="tkm-footer">
        <Button onClick={() => goToStep(1)} disabled={saving}>
          上一步
        </Button>
        <div className="tkm-footer-group">
          <Button onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button
            variant="primary"
            disabled={!canAdvance}
            onClick={handleSave}
          >
            {saving ? "保存中…" : "保存培训课程"}
          </Button>
        </div>
      </div>
    )
  ) : null;

  return (
    <Modal
      open={Boolean(form)}
      onClose={onClose}
      title={form?.id ? "编辑培训课程" : "新增培训课程"}
      width={780}
      footer={footer}
    >
      {form ? (
        <div className="tkm-modal-body">
          <div className="tkm-stepper" role="tablist" aria-label="课程配置步骤">
            <button
              type="button"
              role="tab"
              aria-selected={step === 1}
              className={`tkm-step-btn ${step === 1 ? "is-active" : "is-done"}`}
              onClick={() => goToStep(1)}
            >
              <span className="tkm-step-num">
                {step === 2 ? <Check size={13} /> : "1"}
              </span>
              <span>基本信息与学习资料</span>
            </button>
            <div
              className={`tkm-step-divider ${step === 2 ? "is-done" : ""}`}
              aria-hidden="true"
            />
            <button
              type="button"
              role="tab"
              aria-selected={step === 2}
              disabled={!form.title.trim()}
              className={`tkm-step-btn ${step === 2 ? "is-active" : ""}`}
              onClick={() => goToStep(2)}
            >
              <span className="tkm-step-num">2</span>
              <span>编辑题目（{form.questions.length}）</span>
            </button>
          </div>

          {step === 1 ? (
            <div className="tkm-section">
              <div className="form-grid">
                <Field label="课程名称" required>
                  <input
                    placeholder="例如：试听课高频异议应答规范"
                    value={form.title}
                    onChange={(e) =>
                      setForm({ ...form, title: e.target.value })
                    }
                  />
                </Field>
                <Field label="课程类型">
                  <Select
                    aria-label="课程类型"
                    value={form.required ? "required" : "optional"}
                    onValueChange={(v) =>
                      setForm({ ...form, required: v === "required" })
                    }
                  >
                    <option value="required">必修</option>
                    <option value="optional">选修</option>
                  </Select>
                </Field>
                <Field label="上线状态">
                  <Select
                    aria-label="上线状态"
                    value={form.active ? "active" : "inactive"}
                    onValueChange={(v) =>
                      setForm({ ...form, active: v === "active" })
                    }
                  >
                    <option value="active">已上线</option>
                    <option value="inactive">已下线</option>
                  </Select>
                </Field>
                <Field label="及格分数（0–100）">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={form.passScore}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        passScore: Number(e.target.value),
                      })
                    }
                  />
                </Field>
              </div>

              <Field label="课程简介">
                <textarea
                  rows={2}
                  placeholder="简要说明课程目标、适用老师与学习要求"
                  value={form.summary}
                  onChange={(e) =>
                    setForm({ ...form, summary: e.target.value })
                  }
                />
              </Field>

              <div className="tkm-section">
                <div className="tkm-section-head">
                  <strong>学习资料（{form.materials.length}）</strong>
                </div>

                {materialError ? (
                  <div className="tkm-error-banner" role="alert">
                    <AlertCircle size={16} />
                    <span>{materialError}</span>
                  </div>
                ) : null}

                <label
                  className={`tkm-dropzone ${dragging ? "is-dragging" : ""} ${uploadingFile ? "is-disabled" : ""}`}
                  onDragEnter={handleDragEnter}
                  onDragLeave={handleDragLeave}
                  onDragOver={handleDragOver}
                  onDrop={handleDrop}
                >
                  <div className="tkm-dropzone-info">
                    <span className="tkm-dropzone-icon" aria-hidden="true">
                      <Upload size={17} />
                    </span>
                    <div className="tkm-dropzone-text">
                      <span className="tkm-dropzone-title">
                        {uploadingFile
                          ? "正在上传学习资料…"
                          : "点击或拖拽上传 PDF / MP4 / WebM"}
                      </span>
                      <span className="tkm-dropzone-sub">
                        PDF 最大 30 MB · MP4 / WebM 视频最大 500 MB
                      </span>
                    </div>
                  </div>
                  <input
                    type="file"
                    aria-label="上传 PDF 或视频学习资料"
                    accept={TRAINING_FILE_ACCEPT}
                    multiple
                    disabled={uploadingFile}
                    onChange={handleFileInput}
                  />
                </label>

                {form.materials.length > 0 ? (
                  <div className="tkm-material-list">
                    {form.materials.map((mat, index) => (
                      <div key={mat.id} className="tkm-material-item">
                        <div className="tkm-material-meta">
                          <span
                            className={`tkm-material-badge ${
                              mat.kind === "pdf"
                                ? "pdf"
                                : mat.kind === "video"
                                  ? "video"
                                  : "legacy"
                            }`}
                          >
                            {mat.kind === "video" ? (
                              <Film size={12} />
                            ) : (
                              <FileText size={12} />
                            )}
                            {mat.kind.toUpperCase()}
                          </span>
                          <span className="tkm-material-name">{mat.title}</span>
                          {mat.sizeText ? (
                            <span className="tkm-material-size">
                              {mat.sizeText}
                            </span>
                          ) : null}
                        </div>
                        <div className="tkm-icon-actions">
                          <button
                            type="button"
                            className="tkm-icon-btn"
                            aria-label={`上移资料 ${mat.title}`}
                            disabled={index === 0}
                            onClick={() => moveMaterial(index, -1)}
                          >
                            <ArrowUp size={14} />
                          </button>
                          <button
                            type="button"
                            className="tkm-icon-btn"
                            aria-label={`下移资料 ${mat.title}`}
                            disabled={index === form.materials.length - 1}
                            onClick={() => moveMaterial(index, 1)}
                          >
                            <ArrowDown size={14} />
                          </button>
                          <button
                            type="button"
                            className="tkm-icon-btn danger"
                            aria-label={`移除资料 ${mat.title}`}
                            onClick={() =>
                              setForm({
                                ...form,
                                materials: form.materials.filter(
                                  (m) => m.id !== mat.id,
                                ),
                              })
                            }
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="tkm-section">
              <div className="tkm-quiz-toolbar">
                <div className="tkm-quiz-stats">
                  <span>共 {form.questions.length} 题</span>
                  <span>·</span>
                  <span>及格线 {form.passScore} 分</span>
                </div>
                {form.questions.length >= 2 ? (
                  <div className="tkm-quiz-actions">
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => setAllExpanded(!allExpanded)}
                    >
                      {allExpanded ? "全部收起" : "全部展开"}
                    </Button>
                  </div>
                ) : null}
              </div>

              {form.questions.length === 0 ? (
                <div className="tkm-empty-quiz">
                  <strong>还没有添加考核题目</strong>
                  <p>
                    点击下方「添加单选题」或「添加多选题」开始出题；如本课暂不设随堂测验，也可以直接点击「保存培训课程」。
                  </p>
                </div>
              ) : (
                <div className="tkm-qcard-list">
                  {form.questions.map((q, qIndex) => {
                    const isExpanded = Boolean(expandedIds[q.id]);
                    const error = questionErrors[q.id];
                    const correctLabels = q.answerIndices
                      .map((idx) => letterForIndex(idx))
                      .join("、");
                    return (
                      <div
                        key={q.id}
                        className={`tkm-qcard ${isExpanded ? "" : "is-collapsed"} ${error ? "has-error" : ""}`}
                      >
                        <div className="tkm-qcard-head">
                          <div className="tkm-qcard-titlegroup">
                            <span className="tkm-q-index">
                              第 {qIndex + 1} 题
                            </span>
                            <div
                              className="tkm-type-switch"
                              role="group"
                              aria-label={`第 ${qIndex + 1} 题题型`}
                            >
                              <button
                                type="button"
                                className={`tkm-type-pill ${!q.multi ? "is-active" : ""}`}
                                onClick={() => switchQuestionType(q.id, false)}
                              >
                                单选题
                              </button>
                              <button
                                type="button"
                                className={`tkm-type-pill ${q.multi ? "is-active" : ""}`}
                                onClick={() => switchQuestionType(q.id, true)}
                              >
                                多选题
                              </button>
                            </div>
                          </div>

                          <div className="tkm-icon-actions">
                            <button
                              type="button"
                              className="tkm-icon-btn"
                              aria-label={
                                isExpanded
                                  ? `收起第 ${qIndex + 1} 题`
                                  : `展开第 ${qIndex + 1} 题`
                              }
                              onClick={() =>
                                setExpandedIds((prev) => ({
                                  ...prev,
                                  [q.id]: !isExpanded,
                                }))
                              }
                            >
                              {isExpanded ? (
                                <ChevronDown size={15} />
                              ) : (
                                <ChevronRight size={15} />
                              )}
                            </button>
                            <button
                              type="button"
                              className="tkm-icon-btn"
                              aria-label={`上移第 ${qIndex + 1} 题`}
                              disabled={qIndex === 0}
                              onClick={() => moveQuestion(qIndex, -1)}
                            >
                              <ArrowUp size={14} />
                            </button>
                            <button
                              type="button"
                              className="tkm-icon-btn"
                              aria-label={`下移第 ${qIndex + 1} 题`}
                              disabled={qIndex === form.questions.length - 1}
                              onClick={() => moveQuestion(qIndex, 1)}
                            >
                              <ArrowDown size={14} />
                            </button>
                            <button
                              type="button"
                              className="tkm-icon-btn"
                              aria-label={`复制第 ${qIndex + 1} 题`}
                              onClick={() => duplicateQuestion(qIndex)}
                            >
                              <Copy size={14} />
                            </button>
                            <button
                              type="button"
                              className="tkm-icon-btn danger"
                              aria-label={`删除第 ${qIndex + 1} 题`}
                              onClick={() => removeQuestion(q.id)}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>

                        {!isExpanded ? (
                          <div
                            className="tkm-qcard-summary"
                            role="button"
                            tabIndex={0}
                            onClick={() =>
                              setExpandedIds((prev) => ({
                                ...prev,
                                [q.id]: true,
                              }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                setExpandedIds((prev) => ({
                                  ...prev,
                                  [q.id]: true,
                                }));
                              }
                            }}
                          >
                            <span className="tkm-qcard-summary-text">
                              {q.prompt.trim() || "（未填写题干）"}
                            </span>
                            <span className="tkm-qcard-summary-ans">
                              {correctLabels
                                ? `正确答案：${correctLabels}`
                                : "未设答案"}
                            </span>
                          </div>
                        ) : (
                          <>
                            <Field label={`第 ${qIndex + 1} 题题干`} required>
                              <input
                                aria-label={`第 ${qIndex + 1} 题题干`}
                                placeholder="请输入题目描述"
                                value={q.prompt}
                                onChange={(e) =>
                                  updateQuestion(q.id, (prev) => ({
                                    ...prev,
                                    prompt: e.target.value,
                                  }))
                                }
                              />
                            </Field>

                            <div className="tkm-option-list">
                              {q.options.map((opt, optIndex) => {
                                const isCorrect =
                                  q.answerIndices.includes(optIndex);
                                const letter = letterForIndex(optIndex);
                                return (
                                  <div
                                    key={`${q.id}-opt-${optIndex}`}
                                    className={`tkm-option-row ${isCorrect ? "is-correct" : ""}`}
                                  >
                                    <label className="tkm-answer-toggle">
                                      <input
                                        type={q.multi ? "checkbox" : "radio"}
                                        name={`correct-${q.id}`}
                                        checked={isCorrect}
                                        aria-label={
                                          q.multi
                                            ? `第 ${qIndex + 1} 题勾选正确答案 ${letter}`
                                            : `第 ${qIndex + 1} 题设为正确答案 ${letter}`
                                        }
                                        onChange={() =>
                                          toggleAnswer(q.id, optIndex)
                                        }
                                      />
                                    </label>
                                    <span className="tkm-option-letter">
                                      {letter}
                                    </span>
                                    <input
                                      className="tkm-option-input"
                                      aria-label={`第 ${qIndex + 1} 题选项 ${letter}`}
                                      placeholder={`选项 ${letter}`}
                                      value={opt}
                                      onChange={(e) =>
                                        updateQuestion(q.id, (prev) => ({
                                          ...prev,
                                          options: prev.options.map(
                                            (val, idx) =>
                                              idx === optIndex
                                                ? e.target.value
                                                : val,
                                          ),
                                        }))
                                      }
                                    />
                                    {isCorrect ? (
                                      <span className="tkm-correct-tag">
                                        正确答案
                                      </span>
                                    ) : null}
                                    <button
                                      type="button"
                                      className="tkm-icon-btn danger"
                                      aria-label={`删除第 ${qIndex + 1} 题选项 ${letter}`}
                                      disabled={q.options.length <= 2}
                                      onClick={() =>
                                        removeOption(q.id, optIndex)
                                      }
                                    >
                                      <Trash2 size={14} />
                                    </button>
                                  </div>
                                );
                              })}
                            </div>

                            <div className="tkm-qcard-foot">
                              <Button
                                size="xs"
                                variant="ghost"
                                disabled={q.options.length >= 10}
                                onClick={() => addOption(q.id)}
                              >
                                <Plus size={13} />
                                添加选项
                              </Button>
                              <span className="tkm-hint">
                                {q.multi
                                  ? "勾选左侧复选框可设置多个正确答案"
                                  : "点击左侧单选框设置唯一正确答案"}
                              </span>
                            </div>
                          </>
                        )}

                        {error ? (
                          <div className="tkm-qcard-error" role="alert">
                            {error}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="tkm-quiz-bottom-add">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => addQuestion(false)}
                >
                  <Plus size={14} />
                  添加单选题
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => addQuestion(true)}
                >
                  <Plus size={14} />
                  添加多选题
                </Button>
              </div>
            </div>
          )}
        </div>
      ) : null}
    </Modal>
  );
}
