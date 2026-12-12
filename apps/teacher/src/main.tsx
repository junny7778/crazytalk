import React, { Suspense } from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BusinessProvider, type BusinessLoginProps } from "@crazytalk/shared/react";
import { LazyLoadBoundary, LoadingFailureScreen, LoadingScreen } from "@crazytalk/ui";
import "@crazytalk/ui/styles.css";
import "./styles.css";

const App = React.lazy(() => import("./App"));
const TeacherLoginPage = React.lazy(() =>
  import("./pages/LoginPage").then((m) => ({ default: m.TeacherLoginPage })),
);
const DemoEntry =
  import.meta.env.MODE === "business"
    ? null
    : React.lazy(() => import("./demoEntry"));

function LazyTeacherLogin(props: BusinessLoginProps) {
  return (
    <LazyLoadBoundary>
      <Suspense fallback={<LoadingScreen message="正在加载登录页…" />}>
        <TeacherLoginPage {...props} />
      </Suspense>
    </LazyLoadBoundary>
  );
}

const entry =
  import.meta.env.MODE === "business" || !DemoEntry ? (
    <BusinessProvider
      portal="teacher"
      failureScreen={LoadingFailureScreen}
      loadingScreen={<LoadingScreen message="正在加载业务数据…" />}
      loginPage={LazyTeacherLogin}
    >
      <LazyLoadBoundary>
        <Suspense fallback={<LoadingScreen message="正在加载老师端…" />}>
          <App />
        </Suspense>
      </LazyLoadBoundary>
    </BusinessProvider>
  ) : (
    <LazyLoadBoundary>
      <Suspense fallback={<LoadingScreen message="正在加载演示环境…" />}>
        <DemoEntry />
      </Suspense>
    </LazyLoadBoundary>
  );

const client = new QueryClient();
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={client}>{entry}</QueryClientProvider>
  </React.StrictMode>,
);
