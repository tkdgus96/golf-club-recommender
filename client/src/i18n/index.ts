import i18n from "i18next";
import { initReactI18next } from "react-i18next";

import enCommon from "./locales/en/common.json";
import enHome from "./locales/en/home.json";
import enQuiz from "./locales/en/quiz.json";
import enCatalog from "./locales/en/catalog.json";
import enClubDetail from "./locales/en/clubDetail.json";
import enResults from "./locales/en/results.json";
import enUnits from "./locales/en/units.json";
import enShafts from "./locales/en/shafts.json";
import enSimulator from "./locales/en/simulator.json";
import enCompare from "./locales/en/compare.json";

const SUPPORTED_LANGUAGES = ["en", "ko", "zh", "ja", "es"] as const;
const NAMESPACES = [
  "common",
  "home",
  "quiz",
  "catalog",
  "clubDetail",
  "results",
  "units",
  "shafts",
  "simulator",
  "compare",
] as const;

const LANGUAGE_STORAGE_KEY = "i18nextLng";
const localeLoaders = import.meta.glob<{ default: Record<string, string> }>(
  "./locales/{ko,zh,ja,es}/*.json"
);
const loadedLanguages = new Set<string>(["en"]);
const languageLoadPromises = new Map<string, Promise<void>>();

type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];
type Namespace = (typeof NAMESPACES)[number];

const EN_RESOURCES = {
  common: enCommon,
  home: enHome,
  quiz: enQuiz,
  catalog: enCatalog,
  clubDetail: enClubDetail,
  results: enResults,
  units: enUnits,
  shafts: enShafts,
  simulator: enSimulator,
  compare: enCompare,
};

function normalizeLanguage(language?: string | null): SupportedLanguage {
  if (!language) {
    return "en";
  }
  const twoLetterCode = language.toLowerCase().slice(0, 2);
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(twoLetterCode)
    ? (twoLetterCode as SupportedLanguage)
    : "en";
}

function detectInitialLanguage(): SupportedLanguage {
  if (typeof window === "undefined") {
    return "en";
  }
  const storedLanguage = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
  if (storedLanguage) {
    return normalizeLanguage(storedLanguage);
  }
  return normalizeLanguage(window.navigator.language);
}

async function loadNamespace(language: SupportedLanguage, namespace: Namespace): Promise<void> {
  const loaderKey = `./locales/${language}/${namespace}.json`;
  const loader = localeLoaders[loaderKey];
  if (!loader) {
    throw new Error(`Missing locale loader for ${loaderKey}`);
  }

  const module = await loader();
  i18n.addResourceBundle(language, namespace, module.default, true, true);
}

async function ensureLanguageResources(language: SupportedLanguage): Promise<void> {
  if (language === "en" || loadedLanguages.has(language)) {
    return;
  }

  const existingLoad = languageLoadPromises.get(language);
  if (existingLoad) {
    return existingLoad;
  }

  const loadPromise = Promise.all(NAMESPACES.map((namespace) => loadNamespace(language, namespace)))
    .then(() => {
      loadedLanguages.add(language);
    })
    .finally(() => {
      languageLoadPromises.delete(language);
    });

  languageLoadPromises.set(language, loadPromise);
  return loadPromise;
}

let initializationPromise: Promise<typeof i18n> | null = null;

export async function initializeI18n(): Promise<typeof i18n> {
  if (i18n.isInitialized) {
    return i18n;
  }
  if (initializationPromise) {
    return initializationPromise;
  }

  initializationPromise = (async () => {
    const initialLanguage = detectInitialLanguage();
    await i18n.use(initReactI18next).init({
      resources: {
        en: EN_RESOURCES,
      },
      lng: "en",
      fallbackLng: "en",
      defaultNS: "common",
      ns: [...NAMESPACES],
      interpolation: {
        escapeValue: false,
      },
      returnNull: false,
    });

    if (initialLanguage !== "en") {
      await ensureLanguageResources(initialLanguage);
      await i18n.changeLanguage(initialLanguage);
    }

    if (typeof window !== "undefined") {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, normalizeLanguage(initialLanguage));
    }

    return i18n;
  })();

  return initializationPromise;
}

export async function changeAppLanguage(language: string): Promise<void> {
  const normalizedLanguage = normalizeLanguage(language);
  await ensureLanguageResources(normalizedLanguage);
  await i18n.changeLanguage(normalizedLanguage);

  if (typeof window !== "undefined") {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, normalizedLanguage);
  }
}

export function getCurrentLanguage(): SupportedLanguage {
  return normalizeLanguage(i18n.resolvedLanguage ?? i18n.language);
}

export default i18n;
