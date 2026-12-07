import { configureDemoClock, demoRepository } from "@crazytalk/shared";
import { DemoProvider } from "@crazytalk/shared/react";
import App from "./App";

export default function TeacherDemoEntry() {
  configureDemoClock();
  demoRepository.initializeDemoSamples();
  return (
    <DemoProvider>
      <App />
    </DemoProvider>
  );
}
