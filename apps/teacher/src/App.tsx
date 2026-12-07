import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useInRouterContext,
  useParams,
} from "react-router-dom";
import { ToastProvider } from "@crazytalk/ui";
import "./styles.css";
import { TeacherPortalProvider } from "./context/TeacherContext";
import { TodayPage } from "./pages/TodayPage";
import { AnnouncementsPage } from "./pages/AnnouncementsPage";
import { SchedulePage } from "./pages/SchedulePage";
import { LessonDetailPage } from "./pages/LessonDetailPage";
import { StudentsPage } from "./pages/StudentsPage";
import { StudentDetailPage } from "./pages/StudentDetailPage";
import { StudentFeedbackPage } from "./pages/StudentFeedbackPage";
import {
  StudentFeedbackHistoryPage,
  StudentLessonsPage,
  StudentProgressPage,
} from "./pages/StudentSubpages";
import { MessagesPage } from "./pages/MessagesPage";
import { MePage } from "./pages/MePage";
import { AvailabilityPage } from "./pages/AvailabilityPage";
import { AttendancePage } from "./pages/AttendancePage";
import { FeedbackPage } from "./pages/FeedbackPage";
import { PayPage } from "./pages/PayPage";
import { TrainingDetailPage, TrainingListPage } from "./pages/TrainingPages";
import { AccountPage } from "./pages/AccountPage";

function LessonCloseRedirect({ basePath }: { basePath: string }) {
  const { id } = useParams<{ id: string }>();
  const target = id ? `${basePath}/lessons/${id}` : basePath || "/";
  return <Navigate to={target} replace />;
}

function TeacherRoutes({ basePath }: { basePath: string }) {
  return (
    <ToastProvider variant="mobile">
      <TeacherPortalProvider basePath={basePath}>
        <Routes>
          <Route index element={<TodayPage />} />
          <Route path="announcements" element={<AnnouncementsPage />} />
          <Route path="schedule" element={<SchedulePage />} />
          <Route path="lessons/:id" element={<LessonDetailPage />} />
          <Route
            path="lessons/:id/close"
            element={<LessonCloseRedirect basePath={basePath} />}
          />
          <Route path="students" element={<StudentsPage />} />
          <Route path="students/:id" element={<StudentDetailPage />} />
          <Route path="students/:id/feedback" element={<StudentFeedbackPage />} />
          <Route
            path="students/:id/feedbacks"
            element={<StudentFeedbackHistoryPage />}
          />
          <Route path="students/:id/lessons" element={<StudentLessonsPage />} />
          <Route path="students/:id/progress" element={<StudentProgressPage />} />
          <Route path="messages" element={<MessagesPage />} />
          <Route path="me" element={<MePage />} />
          <Route path="me/availability" element={<AvailabilityPage />} />
          <Route path="me/attendance" element={<AttendancePage />} />
          <Route path="me/feedback" element={<FeedbackPage />} />
          <Route path="me/pay" element={<PayPage />} />
          <Route path="me/training" element={<TrainingListPage />} />
          <Route path="me/training/:courseId" element={<TrainingDetailPage />} />
          <Route path="me/account" element={<AccountPage />} />
          <Route path="*" element={<Navigate to={basePath || "/"} replace />} />
        </Routes>
      </TeacherPortalProvider>
    </ToastProvider>
  );
}

export default function TeacherApp() {
  const inRouter = useInRouterContext();
  if (inRouter) {
    return (
      <Routes>
        <Route path="/teacher/*" element={<TeacherRoutes basePath="/teacher" />} />
        <Route path="*" element={<TeacherRoutes basePath="" />} />
      </Routes>
    );
  }
  return (
    <BrowserRouter>
      <TeacherRoutes basePath="" />
    </BrowserRouter>
  );
}
