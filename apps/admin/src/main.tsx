/// <reference types="vite/client" />
import React, { Suspense } from "react";
import ReactDOM from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BusinessProvider, type BusinessLoginProps } from "@crazytalk/shared/react";
import { LazyLoadBoundary, LoadingFailureScreen, LoadingScreen, ToastProvider } from "@crazytalk/ui";
import "@crazytalk/ui/styles.css";
import "./style.css";

const StudentSurvey = React.lazy(() => import("./components/StudentSurvey"));
const BusinessLogin = React.lazy(() => import("./components/BusinessLogin"));
const App = React.lazy(() => import("./App"));
const DemoEntry =
  import.meta.env.MODE === "business"
    ? null
    : React.lazy(() => import("./demoEntry"));

function LazyBusinessLogin(props: BusinessLoginProps) {
  return (
    <LazyLoadBoundary>
      <Suspense fallback={<LoadingScreen message="正在加载登录页…" />}>
        <BusinessLogin {...props} />
      </Suspense>
    </LazyLoadBoundary>
  );
}

const previousCleanup: (() => void) | undefined = import.meta.hot?.data.cleanupApp;
previousCleanup?.();
const client = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});
const router = createBrowserRouter([
  {
    path: "/intake/:token",
    element: (
      <LazyLoadBoundary>
        <Suspense fallback={<LoadingScreen message="正在加载问卷…" />}>
          <StudentSurvey />
        </Suspense>
      </LazyLoadBoundary>
    ),
  },
  {
    path: "*",
    element:
      import.meta.env.MODE === "business" || !DemoEntry ? (
        <BusinessProvider
          portal="admin"
          loginPage={LazyBusinessLogin}
          failureScreen={LoadingFailureScreen}
          loadingScreen={<LoadingScreen message="正在加载业务数据…" />}
        >
          <LazyLoadBoundary>
            <Suspense fallback={<LoadingScreen message="正在加载工作台…" />}>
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
      ),
  },
]);
const routerView = <RouterProvider router={router} />;
const root = ReactDOM.createRoot(document.getElementById("root")!);
if (import.meta.hot) {
  const hot = import.meta.hot;
  const cleanup = () => {
    if (hot.data.cleanupApp !== cleanup) return;
    delete hot.data.cleanupApp;
    router.dispose();
    root.unmount();
    client.clear();
  };
  hot.data.cleanupApp = cleanup;
  hot.dispose(cleanup);
}
root.render(
  <React.StrictMode>
    <QueryClientProvider client={client}>
      <ToastProvider>{routerView}</ToastProvider>
    </QueryClientProvider>
  </React.StrictMode>,
);
