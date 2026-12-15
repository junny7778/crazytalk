import { useEffect, useRef, useState } from "react";
import { useDemo } from "@crazytalk/shared/react";
import { Button, Field, Modal, useToast } from "@crazytalk/ui";

export default function MarkNotRenewingModal({
  open,
  studentName,
  renewalId,
  studentId,
  onClose,
}: {
  open: boolean;
  studentName: string;
  renewalId: string | null;
  studentId: string | null;
  onClose: () => void;
}) {
  const { act } = useDemo();
  const toast = useToast();
  const [reason, setReason] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const lockRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    setReason("");
    setAttempted(false);
    setError("");
    setSubmitting(false);
    lockRef.current = false;
  }, [open, renewalId, studentId]);

  if (!open || !renewalId || !studentId) return null;

  async function handleSubmit() {
    if (lockRef.current) return;
    const trimmed = reason.trim();
    if (!trimmed) {
      setAttempted(true);
      setError("");
      return;
    }
    lockRef.current = true;
    setSubmitting(true);
    setError("");
    try {
      const result = await act({
        type: "renewal.markNotRenewing",
        renewalId: renewalId!,
        studentId: studentId!,
        reason: trimmed,
      });
      toast(result.message);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "标记失败，请重试");
    } finally {
      lockRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open
      onClose={submitting ? () => {} : onClose}
      title={`标记 ${studentName} 为不续费`}
      description="标记后将不再提醒续费，后续仍可恢复或继续续费。"
      width={480}
      footer={
        <>
          <Button disabled={submitting} onClick={onClose}>
            取消
          </Button>
          <Button
            variant="primary"
            loading={submitting}
            disabled={submitting}
            onClick={() => void handleSubmit()}
          >
            确认标记不续费
          </Button>
        </>
      }
    >
      <div className="stack">
        <Field
          label="不续费原因"
          required
          error={attempted && !reason.trim() ? "请填写不续费原因" : undefined}
        >
          <textarea
            aria-label="不续费原因"
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="请填写家长明确不续费的原因（如课程安排、预算、切换机构等）"
          />
        </Field>
        {error && (
          <div className="notice" role="alert">
            {error}
          </div>
        )}
      </div>
    </Modal>
  );
}
