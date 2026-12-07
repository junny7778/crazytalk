import React from "react";
import { configureDemoClock, demoRepository } from "@crazytalk/shared";
import { DemoProvider } from "@crazytalk/shared/react";
import App from "./App";

export default function AdminDemoEntry() {
  const [error] = React.useState(() => {
    try {
      configureDemoClock();
      demoRepository.initializeDemoSamples();
      return "";
    } catch (cause) {
      return String(cause);
    }
  });
  if (error) {
    return (
      <main className="panel">
        <p role="alert">{error}</p>
        <button onClick={() => location.reload()}>重新读取</button>
      </main>
    );
  }
  return (
    <DemoProvider>
      <App />
    </DemoProvider>
  );
}
