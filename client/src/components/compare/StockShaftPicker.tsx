import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Shaft } from "../../types";
import { getStockShafts } from "../../services/api";

type Market = "KR" | "JP" | "US";

interface StockShaftPickerProps {
  label: string;
  selectedShaft: Shaft | null;
  onSelect: (shaft: Shaft | null) => void;
}

const MARKETS: Market[] = ["KR", "JP", "US"];

function inMarket(shaft: Shaft, market: Market) {
  const value = shaft.stockMarket ?? "";
  return market === "US" ? value === "US" : value.split("+").includes(market);
}

const familyKey = (shaft: Shaft) => `${shaft.stockFamily ?? ""}|${shaft.stockYear ?? ""}`;
const shaftName = (shaft: Shaft) =>
  shaft.flexLabel && shaft.title.endsWith(shaft.flexLabel)
    ? shaft.title.slice(0, -shaft.flexLabel.length).trim()
    : shaft.title;

export default function StockShaftPicker({ label, selectedShaft, onSelect }: StockShaftPickerProps) {
  const { t } = useTranslation("compare");
  const [all, setAll] = useState<Shaft[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const [market, setMarket] = useState<Market>("KR");
  const [oem, setOem] = useState("");
  const [family, setFamily] = useState("");
  const [head, setHead] = useState("");
  const [model, setModel] = useState("");

  useEffect(() => {
    let cancelled = false;
    getStockShafts()
      .then((rows) => {
        if (!cancelled) setAll(rows);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const marketRows = useMemo(() => all.filter((shaft) => inMarket(shaft, market)), [all, market]);
  const oems = useMemo(
    () => Array.from(new Set(marketRows.map((shaft) => shaft.stockOem ?? ""))).filter(Boolean).sort(),
    [marketRows]
  );
  const oemRows = useMemo(() => marketRows.filter((shaft) => shaft.stockOem === oem), [marketRows, oem]);
  const families = useMemo(() => {
    const seen = new Map<string, { key: string; name: string; year: number | null }>();
    oemRows.forEach((shaft) => {
      const key = familyKey(shaft);
      if (!seen.has(key)) seen.set(key, { key, name: shaft.stockFamily ?? "", year: shaft.stockYear ?? null });
    });
    return Array.from(seen.values()).sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || a.name.localeCompare(b.name));
  }, [oemRows]);
  const familyRows = useMemo(() => oemRows.filter((shaft) => familyKey(shaft) === family), [oemRows, family]);
  const heads = useMemo(
    () => Array.from(new Set(familyRows.flatMap((shaft) => shaft.stockHeads ?? []))).sort(),
    [familyRows]
  );
  const headRows = useMemo(
    () => (head ? familyRows.filter((shaft) => shaft.stockHeads?.includes(head)) : familyRows),
    [familyRows, head]
  );
  const models = useMemo(
    () => Array.from(new Set(headRows.map(shaftName))).sort(),
    [headRows]
  );
  const flexRows = useMemo(
    () =>
      headRows
        .filter((shaft) => shaftName(shaft) === model)
        .sort((a, b) => Number(a.weight) - Number(b.weight)),
    [headRows, model]
  );

  // Each choice clears the ones after it
  const choose = {
    market: (value: Market) => {
      setMarket(value);
      setOem("");
      setFamily("");
      setHead("");
      setModel("");
      onSelect(null);
    },
    oem: (value: string) => {
      setOem(value);
      setFamily("");
      setHead("");
      setModel("");
      onSelect(null);
    },
    family: (value: string) => {
      setFamily(value);
      setHead("");
      setModel("");
      onSelect(null);
    },
    head: (value: string) => {
      setHead(value);
      setModel("");
      onSelect(null);
    },
    model: (value: string) => {
      setModel(value);
      onSelect(null);
    },
  };

  // A single flex option needs no extra click
  useEffect(() => {
    if (flexRows.length === 1 && selectedShaft?.id !== flexRows[0].id) onSelect(flexRows[0]);
  }, [flexRows, selectedShaft, onSelect]);

  const selected = selectedShaft?.isStock ? selectedShaft : null;
  const missing = t("stock.notPublished");

  return (
    <div className="shaft-selector stock-picker">
      <span className="selector-label">{label}</span>
      <p className="stock-help">{t("stock.help")}</p>

      <div className="stock-markets" role="group" aria-label={t("stock.market")}>
        {MARKETS.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={market === value}
            onClick={() => choose.market(value)}
          >
            {t(`stock.markets.${value}`)}
          </button>
        ))}
      </div>

      {loading ? (
        <p className="stock-help">{t("stock.loading")}</p>
      ) : failed ? (
        <p className="stock-help">{t("stock.loadFailed")}</p>
      ) : (
        <div className="stock-fields">
          <label>
            <span>{t("stock.brand")}</span>
            <select value={oem} onChange={(event) => choose.oem(event.target.value)}>
              <option value="">{t("stock.choose")}</option>
              {oems.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>{t("stock.model")}</span>
            <select value={family} disabled={!oem} onChange={(event) => choose.family(event.target.value)}>
              <option value="">{t("stock.choose")}</option>
              {families.map((item) => (
                <option key={item.key} value={item.key}>
                  {item.name}
                  {item.year ? ` (${item.year})` : ""}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>{t("stock.head")}</span>
            <select value={head} disabled={!family || heads.length === 0} onChange={(event) => choose.head(event.target.value)}>
              <option value="">{t("stock.allHeads")}</option>
              {heads.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>{t("stock.shaft")}</span>
            <select value={model} disabled={!family} onChange={(event) => choose.model(event.target.value)}>
              <option value="">{t("stock.choose")}</option>
              {models.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>{t("stock.flex")}</span>
            <select
              value={selected && flexRows.some((row) => row.id === selected.id) ? selected.id : ""}
              disabled={!model}
              onChange={(event) => onSelect(flexRows.find((row) => row.id === event.target.value) ?? null)}
            >
              <option value="">{t("stock.choose")}</option>
              {flexRows.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.flexLabel ?? row.flex} · {Number(row.weight)}g
                </option>
              ))}
            </select>
          </label>
          {market === "KR" && (
            <p className="stock-note">{t("stock.koreaCoverage", { brands: oems.join(", ") })}</p>
          )}
        </div>
      )}

      {selected && (
        <div className="selected-shaft stock-selected">
          <strong>
            {selected.vendor} {selected.title}
          </strong>
          <dl>
            <div>
              <dt>{t("stock.weight")}</dt>
              <dd className="num">{Number(selected.weight)}g</dd>
            </div>
            <div>
              <dt>{t("stock.torque")}</dt>
              <dd className="num">{selected.torque ? `${selected.torque}°` : missing}</dd>
            </div>
            <div>
              <dt>{t("stock.launchSpin")}</dt>
              <dd>
                {selected.launch || selected.spin
                  ? `${selected.launch || missing} / ${selected.spin || missing}`
                  : selected.kickPoint
                  ? `${t("stock.kickPoint")} ${selected.kickPoint}`
                  : missing}
              </dd>
            </div>
          </dl>
          <p className={`stock-type is-${selected.stockType ?? "unknown"}`}>
            {t(`stock.types.${selected.stockType ?? "unknown"}`)}
          </p>
          {selected.sourceUrl && (
            <a className="stock-source" href={selected.sourceUrl} target="_blank" rel="noreferrer">
              {t("stock.source")}
            </a>
          )}
        </div>
      )}
    </div>
  );
}
