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
      <h2 id="page-control-title">Pagination</h2>
      <label className="page-input-label" htmlFor="page-count">
        Pages intérieures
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
      <p id="page-count-hint" className="field-hint">Minimum : {minimum}</p>
      {error ? <p id={errorId} className="field-error" role="alert">{error}</p> : null}
    </section>
  );
}
