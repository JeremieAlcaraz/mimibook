import type { CoverGeometry } from "../domain/coverGeometry";

export interface GeometrySummaryProps {
  readonly geometry: CoverGeometry;
}

export function GeometrySummary({ geometry }: GeometrySummaryProps) {
  return (
    <section className="geometry-summary" aria-labelledby="geometry-summary-title">
      <div className="section-heading">
        <p className="eyebrow">Géométrie live</p>
        <h2 id="geometry-summary-title">Dimensions printer</h2>
      </div>

      <dl className="metric-grid">
        <div className="metric-card metric-card--primary">
          <dt>Dos</dt>
          <dd>{formatMillimeters(geometry.spineWidth.millimeters)} <span>mm</span></dd>
          <small>{formatInches(geometry.spineWidth.inches)} in</small>
        </div>
        <div className="metric-card">
          <dt>Planche complète</dt>
          <dd>{formatMillimeters(geometry.canvas.width.millimeters)} <span>mm</span></dd>
          <small>{formatPoints(geometry.canvas.width.points)} pt</small>
        </div>
        <div className="metric-card">
          <dt>Hauteur</dt>
          <dd>{formatMillimeters(geometry.canvas.height.millimeters)} <span>mm</span></dd>
          <small>{formatPoints(geometry.canvas.height.points)} pt</small>
        </div>
      </dl>

      <div className={`spine-status spine-status--${geometry.spineText.allowed ? "ready" : "waiting"}`}>
        <span className="spine-status__mark" aria-hidden="true" />
        <div>
          <strong>{spineStatusTitle(geometry)}</strong>
          <p>{spineStatusDetail(geometry)}</p>
        </div>
      </div>
    </section>
  );
}

function spineStatusTitle(geometry: CoverGeometry): string {
  if (geometry.spineText.allowed) return "Le texte tient sur le dos";
  if (!geometry.spineText.pageCountEligible) return "Garde le dos sans texte";
  return "Le dos reste trop étroit";
}

function spineStatusDetail(geometry: CoverGeometry): string {
  if (geometry.spineText.allowed) {
    return `Un retrait de ${formatMillimeters(geometry.spineText.minimumHorizontalInset.millimeters)} mm est préservé de chaque côté.`;
  }
  if (!geometry.spineText.pageCountEligible) return "Lulu déconseille le texte sur le dos à 80 pages ou moins.";
  return "La pagination convient, mais les retraits latéraux ne tiennent pas encore.";
}

function formatInches(value: number): string {
  return value.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
}

function formatMillimeters(value: number): string {
  return value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

function formatPoints(value: number): string {
  return value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}
