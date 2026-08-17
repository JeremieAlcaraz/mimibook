const PAGE_COUNT_PRESETS = [32, 80, 85, 204, 240] as const;

export interface PageCountControlProps {
  readonly value: string;
  readonly minimum: number;
  readonly error: string | null;
  readonly onChange: (value: string) => void;
}

export function PageCountControl({ value, minimum, error, onChange }: PageCountControlProps) {
  const errorId = "page-count-error";

  return (
    <section className="page-control" aria-labelledby="page-control-title">
      <div className="section-heading">
        <p className="eyebrow">Intérieur</p>
        <h2 id="page-control-title">Pagination</h2>
      </div>

      <label className="page-input-label" htmlFor="page-count">
        Pages intérieures finales
      </label>
      <div className={`page-input-shell${error ? " page-input-shell--error" : ""}`}>
        <input
          id="page-count"
          name="pageCount"
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="off"
          value={value}
          aria-invalid={error ? "true" : "false"}
          aria-describedby={error ? errorId : "page-count-hint"}
          onChange={(event) => onChange(event.target.value)}
        />
        <span>pages</span>
      </div>
      <p id="page-count-hint" className="field-hint">Minimum pour ce profil paperback : {minimum}</p>
      {error ? <p id={errorId} className="field-error" role="alert">{error}</p> : null}

      <div className="preset-group" aria-label="Exemples de pagination">
        <span>Exemples</span>
        <div className="preset-list">
          {PAGE_COUNT_PRESETS.map((pageCount) => (
            <button
              key={pageCount}
              type="button"
              className={value === String(pageCount) ? "preset-button preset-button--active" : "preset-button"}
              aria-pressed={value === String(pageCount)}
              onClick={() => onChange(String(pageCount))}
            >
              {pageCount}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
