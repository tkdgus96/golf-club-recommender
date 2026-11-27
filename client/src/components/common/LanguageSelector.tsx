import { useTranslation } from "react-i18next";
import { changeAppLanguage, getCurrentLanguage } from "../../i18n";

const LANGUAGES = [
  { code: "en", label: "EN" },
  { code: "ko", label: "한국어" },
  { code: "zh", label: "中文" },
  { code: "es", label: "ES" },
  { code: "ja", label: "日本語" },
];

export default function LanguageSelector() {
  const { i18n } = useTranslation();

  const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    void changeAppLanguage(e.target.value);
  };

  return (
    <select
      className="language-selector"
      value={i18n.resolvedLanguage?.substring(0, 2) || getCurrentLanguage()}
      onChange={handleChange}
      aria-label="Language"
    >
      {LANGUAGES.map((lang) => (
        <option key={lang.code} value={lang.code}>
          {lang.label}
        </option>
      ))}
    </select>
  );
}
