import type { CoverGeometry } from "../domain/coverGeometry";

export interface GeometrySummaryProps {
  readonly geometry: CoverGeometry;
}

export function GeometrySummary({ geometry }: GeometrySummaryProps) {
  return (
    <section className="geometry-summary" aria-labelledby="geometry-summary-title">
      <h2 id="geometry-summary-title">Dimensions</h2>
      <dl className="metric-list">
        <div>
          <dt>Dos</dt>
          <dd>{formatMillimeters(geometry.spineWidth.millimeters)} mm</dd>
        </div>
        <div>
          <dt>Planche</dt>
          <dd>
            {formatMillimeters(geometry.canvas.width.millimeters)} × {formatMillimeters(geometry.canvas.height.millimeters)} mm
          </dd>
        </div>
      </dl>
      <p className={`spine-note spine-note--${geometry.spineText.allowed ? "ready" : "waiting"}`}>
        <i aria-hidden="true" /> {spineStatus(geometry)}
      </p>
    </section>
  );
}

function spineStatus(geometry: CoverGeometry): string {
  if (geometry.spineText.allowed) return "Texte possible sur le dos";
  if (!geometry.spineText.pageCountEligible) return "Dos sans texte recommandé";
  return "Dos trop étroit pour le texte";
}

function formatMillimeters(value: number): string {
  return value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}
