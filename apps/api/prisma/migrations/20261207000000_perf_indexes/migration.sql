-- CreateIndex
CREATE INDEX IF NOT EXISTS "Account_teacherId_idx" ON "Account"("teacherId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Session_accountId_idx" ON "Session"("accountId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Session_expiresAt_idx" ON "Session"("expiresAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "AppliedCommand_accountId_createdAt_idx" ON "AppliedCommand"("accountId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Student_position_idx" ON "Student"("position");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Teacher_position_idx" ON "Teacher"("position");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Lesson_position_idx" ON "Lesson"("position");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Feedback_position_idx" ON "Feedback"("position");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Credit_position_idx" ON "Credit"("position");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Credit_studentId_idx" ON "Credit"("studentId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Credit_orderId_idx" ON "Credit"("orderId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Credit_lessonId_idx" ON "Credit"("lessonId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Event_position_idx" ON "Event"("position");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TeacherAction_position_idx" ON "TeacherAction"("position");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Payroll_position_idx" ON "Payroll"("position");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Report_position_idx" ON "Report"("position");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Role_position_idx" ON "Role"("position");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TeamAccount_position_idx" ON "TeamAccount"("position");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Catalog_position_idx" ON "Catalog"("position");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Leave_position_idx" ON "Leave"("position");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Referral_position_idx" ON "Referral"("position");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Task_position_idx" ON "Task"("position");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ClassInAccount_position_idx" ON "ClassInAccount"("position");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Order_position_idx" ON "Order"("position");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SlotLock_position_idx" ON "SlotLock"("position");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PayTerms_position_idx" ON "PayTerms"("position");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Settlement_position_idx" ON "Settlement"("position");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ClassInJob_status_retryAt_createdAt_idx" ON "ClassInJob"("status", "retryAt", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ClassInJob_lessonId_status_idx" ON "ClassInJob"("lessonId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ClassInJob_operation_createdAt_idx" ON "ClassInJob"("operation", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ClassInWebhook_processedAt_error_receivedAt_idx" ON "ClassInWebhook"("processedAt", "error", "receivedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ClassInWebhook_receivedAt_idx" ON "ClassInWebhook"("receivedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ClassInLesson_courseId_classId_idx" ON "ClassInLesson"("courseId", "classId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ClassInLesson_courseId_idx" ON "ClassInLesson"("courseId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ClassInLesson_activityId_idx" ON "ClassInLesson"("activityId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TeacherCheckIn_position_idx" ON "TeacherCheckIn"("position");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Announcement_position_idx" ON "Announcement"("position");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TeacherMessage_position_idx" ON "TeacherMessage"("position");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TrainingCourse_position_idx" ON "TrainingCourse"("position");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TrainingAttempt_position_idx" ON "TrainingAttempt"("position");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StudentFeedback_position_idx" ON "StudentFeedback"("position");
