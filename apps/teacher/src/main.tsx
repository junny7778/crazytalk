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

function preferredLoadingLanguage(): "zh" | "en" {
  try {
    const stored = window.sessionStorage.getItem("ct-h5-login-lang");
    if (stored === "en" || stored === "zh") return stored;
    if (typeof navigator !== "undefined" && /^en\b/i.test(navigator.language)) {
      return "en";
    }
  } catch {
    /* ignore storage errors */
  }
  return "zh";
}

function loadingMessage(zhText: string, enText: string): string {
  return preferredLoadingLanguage() === "en" ? enText : zhText;
}

function LazyTeacherLogin(props: BusinessLoginProps) {
  return (
    <LazyLoadBoundary>
      <Suspense fallback={<LoadingScreen message={loadingMessage("正在加载登录页…", "Loading sign-in…")} />}>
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
      loadingScreen={<LoadingScreen message={loadingMessage("正在加载业务数据…", "Loading workspace…")} />}
      loginPage={LazyTeacherLogin}
    >
      <LazyLoadBoundary>
        <Suspense fallback={<LoadingScreen message={loadingMessage("正在加载老师端…", "Loading teacher portal…")} />}>
          <App />
        </Suspense>
      </LazyLoadBoundary>
    </BusinessProvider>
  ) : (
    <LazyLoadBoundary>
      <Suspense fallback={<LoadingScreen message={loadingMessage("正在加载演示环境…", "Loading demo environment…")} />}>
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
