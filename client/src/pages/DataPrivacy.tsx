import { useState } from "react";
import { useTranslation } from "react-i18next";
import "../styles/non-home.css";

function downloadJson(fileName: string, payload: unknown) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

export default function DataPrivacy() {
  const { t } = useTranslation("common");
  const [message, setMessage] = useState("");

  const exportData = () => {
    const payload: Record<string, unknown> = {};
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key) continue;
      if (key.startsWith("golf-") || key.startsWith("shared-report:")) {
        payload[key] = window.localStorage.getItem(key);
      }
    }

    downloadJson(
      `golffit-data-export-${new Date().toISOString().slice(0, 10)}.json`,
      payload
    );
    setMessage(t("privacy.messages.exported"));
  };

  const deleteAllData = () => {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key) continue;
      if (key.startsWith("golf-") || key.startsWith("shared-report:")) {
        keys.push(key);
      }
    }

    keys.forEach((key) => window.localStorage.removeItem(key));
    setMessage(t("privacy.messages.deleted"));
  };

  return (
    <div className="privacy-page">
      <div className="catalog-header">
        <h1>{t("privacy.title")}</h1>
        <p>{t("privacy.subtitle")}</p>
      </div>

      <div className="quiz-step">
        <h2>{t("privacy.policyTitle")}</h2>
        <p>{t("privacy.body.p1")}</p>
        <p>{t("privacy.body.p2")}</p>
        <p>{t("privacy.body.p3")}</p>
      </div>

      <div className="results-actions">
        <button className="btn btn-secondary" onClick={exportData}>
          {t("privacy.actions.export")}
        </button>
        <button className="btn btn-secondary" onClick={deleteAllData}>
          {t("privacy.actions.delete")}
        </button>
      </div>

      {message && <p className="results-action-message">{message}</p>}
    </div>
  );
}
