import { useMemo, useState } from "react";

import { computeCoverGeometry } from "../domain/coverGeometry";
import {
  LULU_POCKETBOOK_PAPERBACK_PROFILE_ID,
  getLayoutProfile,
} from "../domain/layoutProfile";
import { CoverPreview } from "./CoverPreview";
import { GeometrySummary } from "./GeometrySummary";
import { PageCountControl } from "./PageCountControl";
import { parsePageCountInput } from "./pageCount";

const PROFILE_ID = LULU_POCKETBOOK_PAPERBACK_PROFILE_ID;
/** Initial demo value bound to the audited Lulu reference, never used as a geometry constant. */
const AUDITED_REFERENCE_PAGE_COUNT = "204";

export function App() {
  const profile = getLayoutProfile(PROFILE_ID);
  const [pageCountValue, setPageCountValue] = useState(AUDITED_REFERENCE_PAGE_COUNT);
  const [showGuides, setShowGuides] = useState(true);
  const [showSafeAreas, setShowSafeAreas] = useState(true);
  const parsedPageCount = parsePageCountInput(pageCountValue, profile.minimumPageCount);
  const geometry = useMemo(
    () => parsedPageCount.valid ? computeCoverGeometry(PROFILE_ID, parsedPageCount.pageCount) : null,
    [parsedPageCount],
  );

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#workspace" aria-label="Cover Workshop — aller à l’espace de travail">
          <span className="brand-mark" aria-hidden="true">C</span>
          <span>
            <strong>Cover Workshop</strong>
            <small>Print geometry</small>
          </span>
        </a>
        <div className="topbar-meta">
          <span className="profile-pill">Lulu · Pocket Book</span>
          <span className="draft-state"><i aria-hidden="true" /> Aperçu non sauvegardé</span>
        </div>
      </header>

      <main id="workspace" className="workspace">
        <aside className="control-panel" aria-label="Paramètres de couverture">
          <div className="control-intro">
            <p className="eyebrow">Paperback · Perfect Bound</p>
            <h1>La couverture suit le livre.</h1>
            <p>
              Modifie la pagination intérieure : le dos et la planche se recalculent depuis les règles physiques validées.
            </p>
          </div>

          <PageCountControl
            value={pageCountValue}
            minimum={profile.minimumPageCount}
            error={parsedPageCount.error}
            onChange={setPageCountValue}
          />

          {geometry ? <GeometrySummary geometry={geometry} /> : (
            <section className="geometry-empty" aria-live="polite">
              <span aria-hidden="true">↳</span>
              <p>Entre une pagination valide pour afficher les dimensions printer.</p>
            </section>
          )}

          <fieldset className="display-controls">
            <legend>Repères d’aperçu</legend>
            <Toggle checked={showGuides} label="Lignes de coupe" onChange={setShowGuides} />
            <Toggle checked={showSafeAreas} label="Zones de sécurité" onChange={setShowSafeAreas} />
          </fieldset>
        </aside>

        <section className="preview-panel" aria-labelledby="preview-title">
          <div className="preview-heading">
            <div>
              <p className="eyebrow">Integrated spread</p>
              <h2 id="preview-title">Quatrième, dos, première</h2>
            </div>
            {geometry ? (
              <p className="preview-status" role="status" aria-live="polite">
                <span aria-hidden="true">●</span> Géométrie prête · {geometry.pageCount} pages
              </p>
            ) : null}
          </div>

          <div className="preview-stage">
            {geometry ? (
              <CoverPreview
                geometry={geometry}
                showGuides={showGuides}
                showSafeAreas={showSafeAreas}
              />
            ) : (
              <div className="preview-placeholder" role="status">
                <span aria-hidden="true">—</span>
                <strong>Aperçu suspendu</strong>
                <p>Corrige la pagination pour recalculer la planche.</p>
              </div>
            )}
          </div>

          <div className="legend" aria-label="Légende de l’aperçu">
            <span><i className="legend-swatch legend-swatch--bleed" /> Fond perdu</span>
            <span><i className="legend-line legend-line--trim" /> Coupe</span>
            <span><i className="legend-line legend-line--safe" /> Zone sûre</span>
          </div>
        </section>
      </main>
    </div>
  );
}

interface ToggleProps {
  readonly checked: boolean;
  readonly label: string;
  readonly onChange: (checked: boolean) => void;
}

function Toggle({ checked, label, onChange }: ToggleProps) {
  return (
    <label className="toggle-row">
      <span>{label}</span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="toggle-track" aria-hidden="true"><span /></span>
    </label>
  );
}
