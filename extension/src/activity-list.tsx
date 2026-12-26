import { Fragment, useState, type ReactNode } from "react";
import { t } from "./i18n";

export function PageWindow<T>({ items, label, size = 25, children, counts = false, resetKey = "" }: {
  items: readonly T[];
  label: string;
  size?: number;
  counts?: boolean;
  resetKey?: string;
  children: (page: readonly T[]) => ReactNode;
}) {
  const [position, setPosition] = useState({ index: 0, resetKey });
  function setIndex(index: number) {
    setPosition({ index, resetKey });
  }
  const pages = Math.max(1, Math.ceil(items.length / size));
  const page = position.resetKey === resetKey ? Math.min(position.index, pages - 1) : 0;
  if (position.index !== page || position.resetKey !== resetKey) setIndex(page);
  const start = page * size;
  const visible = items.slice(start, start + size);
  return <>
    {(counts || pages > 1) && (
      <div className="page-window" role="group" aria-label={label}>
        <span role="status" aria-atomic="true">
          {t("Showing")} {items.length ? start + 1 : 0}–{start + visible.length} / {items.length}
        </span>
        {pages > 1 && <div className="page-controls">
          <button aria-label={t("Previous page")} aria-disabled={page === 0} onClick={() => {
            if (page > 0) setIndex(page - 1);
          }}>{t("Previous page")}</button>
          <select aria-label={label} value={page} onChange={e => { setIndex(Number(e.target.value)); }}>
            {Array.from({ length: pages }, (_, i) =>
              <option value={i} key={i}>{i + 1} / {pages}</option>)}
          </select>
          <button aria-label={t("Next page")} aria-disabled={page === pages - 1} onClick={() => {
            if (page < pages - 1) setIndex(page + 1);
          }}>{t("Next page")}</button>
        </div>}
      </div>
    )}
    <Fragment key={resetKey + "/" + String(page)}>{children(visible)}</Fragment>
  </>;
}
