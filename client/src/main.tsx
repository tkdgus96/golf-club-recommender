import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { initializeI18n } from "./i18n";
import { UnitProvider } from "./contexts/UnitContext";
import { ProfileProvider } from "./contexts/ProfileContext";
import { ExperimentProvider } from "./contexts/ExperimentContext";
import AppErrorBoundary from "./components/common/AppErrorBoundary";
import { ensureGlobalMonitoring } from "./utils/monitoring";
import App from "./App.tsx";

ensureGlobalMonitoring();

const root = createRoot(document.getElementById("root")!);

const renderApplication = () => {
  root.render(
    <StrictMode>
      <UnitProvider>
        <ExperimentProvider>
          <ProfileProvider>
            <AppErrorBoundary>
              <App />
            </AppErrorBoundary>
          </ProfileProvider>
        </ExperimentProvider>
      </UnitProvider>
    </StrictMode>
  );
};

initializeI18n()
  .catch((error) => {
    console.error("i18n initialization failed, rendering with fallback locale.", error);
  })
  .finally(() => {
    renderApplication();
  });

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    if (import.meta.env.DEV) {
      // Avoid stale cached bundles in local development.
      navigator.serviceWorker
        .getRegistrations()
        .then((registrations) =>
          Promise.all(registrations.map((registration) => registration.unregister()))
        )
        .catch(() => undefined);

      if ("caches" in window) {
        caches
          .keys()
          .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
          .catch(() => undefined);
      }
      return;
    }

    navigator.serviceWorker.register("/sw.js").catch((error) => {
      console.error("Service worker registration failed:", error);
    });
  });
}
