import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import LanguageSelector from "../common/LanguageSelector";
import UnitToggle from "../common/UnitToggle";

export default function Header() {
  const location = useLocation();
  const { t } = useTranslation("common");
  const forceDocumentNavigation = location.pathname === "/results";

  const isActive = (path: string) =>
    location.pathname === path ? "active" : "";

  return (
    <header className="header">
      <div className="header-inner">
        <Link to="/" className="logo">
          <svg className="logo-mark" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <path d="M6 2v16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            <path d="M6 3l10 3.5L6 10z" fill="currentColor" />
          </svg>
          {t("nav.logo")}
        </Link>
        <nav className="nav">
          <Link
            to="/"
            className={`nav-link ${isActive("/")}`}
            reloadDocument={forceDocumentNavigation}
          >
            {t("nav.home")}
          </Link>
          <Link
            to="/quiz"
            className={`nav-link ${isActive("/quiz")}`}
            reloadDocument={forceDocumentNavigation}
          >
            {t("nav.quiz")}
          </Link>
          <Link
            to="/catalog"
            className={`nav-link ${isActive("/catalog")}`}
            reloadDocument={forceDocumentNavigation}
          >
            {t("nav.catalog")}
          </Link>
          <Link
            to="/shafts"
            className={`nav-link ${isActive("/shafts")}`}
            reloadDocument={forceDocumentNavigation}
          >
            {t("nav.shafts")}
          </Link>
          <Link
            to="/simulator"
            className={`nav-link ${isActive("/simulator")}`}
            reloadDocument={forceDocumentNavigation}
          >
            {t("nav.simulator")}
          </Link>
          <Link
            to="/compare"
            className={`nav-link ${isActive("/compare")}`}
            reloadDocument={forceDocumentNavigation}
          >
            {t("nav.compare")}
          </Link>
          <Link
            to="/my-fits"
            className={`nav-link ${isActive("/my-fits")}`}
            reloadDocument={forceDocumentNavigation}
          >
            {t("nav.myFits")}
          </Link>
          <Link
            to="/coach"
            className={`nav-link ${isActive("/coach")}`}
            reloadDocument={forceDocumentNavigation}
          >
            {t("nav.coach", { defaultValue: "Coach" })}
          </Link>
        </nav>
        <div className="header-controls">
          <UnitToggle />
          <LanguageSelector />
        </div>
      </div>
    </header>
  );
}
