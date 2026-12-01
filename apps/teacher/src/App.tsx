import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useInRouterContext,
} from "react-router-dom";
import "./styles.css";
import { TeacherPortalProvider } from "./context/TeacherContext";
import { TodayPage } from "./pages/TodayPage";
import { SchedulePage } from "./pages/SchedulePage";
import { LessonDetailPage } from "./pages/LessonDetailPage";
import { CloseLessonPage } from "./pages/CloseLessonPage";
import { StudentsPage } from "./pages/StudentsPage";
import { StudentDetailPage } from "./pages/StudentDetailPage";
import { MessagesPage } from "./pages/MessagesPage";
import { MePage } from "./pages/MePage";
import { AvailabilityPage } from "./pages/AvailabilityPage";
import { AttendancePage } from "./pages/AttendancePage";
import { FeedbackPage } from "./pages/FeedbackPage";
import { PayPage } from "./pages/PayPage";
import { TrainingDetailPage, TrainingListPage } from "./pages/TrainingPages";
import { AccountPage } from "./pages/AccountPage";

function TeacherRoutes({ basePath }: { basePath: string }) {
  return (
    <TeacherPortalProvider basePath={basePath}>
      <Routes>
        <Route index element={<TodayPage />} />
        <Route path="schedule" element={<SchedulePage />} />
        <Route path="lessons/:id" element={<LessonDetailPage />} />
        <Route path="lessons/:id/close" element={<CloseLessonPage />} />
        <Route path="students" element={<StudentsPage />} />
        <Route path="students/:id" element={<StudentDetailPage />} />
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
