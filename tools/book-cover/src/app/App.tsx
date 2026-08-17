import { useMemo, useState } from "react";

import { computeCoverGeometry } from "../domain/coverGeometry";
import { layoutCoverContent } from "../domain/contentLayout";
import {
  LULU_POCKETBOOK_PAPERBACK_PROFILE_ID,
  getLayoutProfile,
} from "../domain/layoutProfile";
import { ContentPanel } from "./ContentPanel";
import { CoverPreview } from "./CoverPreview";
import { GeometrySummary } from "./GeometrySummary";
import { PageCountControl } from "./PageCountControl";
import { parsePageCountInput } from "./pageCount";
import { useCoverEditor } from "./useCoverEditor";

const PROFILE_ID = LULU_POCKETBOOK_PAPERBACK_PROFILE_ID;
/** Initial demo value bound to the audited Lulu reference, never used as a geometry constant. */
const AUDITED_REFERENCE_PAGE_COUNT = "204";

export function App() {
  const profile = getLayoutProfile(PROFILE_ID);
  const [pageCountValue, setPageCountValue] = useState(AUDITED_REFERENCE_PAGE_COUNT);
  const [showGuides, setShowGuides] = useState(true);
  const [showSafeAreas, setShowSafeAreas] = useState(true);
  const editor = useCoverEditor();
  const parsedPageCount = parsePageCountInput(pageCountValue, profile.minimumPageCount);
  const geometry = useMemo(
    () => parsedPageCount.valid ? computeCoverGeometry(PROFILE_ID, parsedPageCount.pageCount) : null,
    [parsedPageCount],
  );
  const selectedLayout = geometry && editor.selectedId
    ? layoutCoverContent(editor.project.content, geometry).find(({ element }) => element.id === editor.selectedId)
    : null;
  const selectedWarning = selectedLayout?.warnings.includes("spine-text-not-allowed")
    ? "Le texte n’est pas autorisé sur ce dos."
    : selectedLayout?.warnings.includes("outside-safe-area")
      ? "Cet élément sort de la zone sûre."
      : null;

  return (
    <main className="workspace">
      <aside className="control-panel" aria-label="Paramètres de couverture">
        <header className="tool-heading">
          <h1>Couverture</h1>
          <p>Lulu Pocket Book · Perfect Bound</p>
        </header>

        <PageCountControl
          value={pageCountValue}
          minimum={profile.minimumPageCount}
          error={parsedPageCount.error}
          onChange={setPageCountValue}
        />

        {geometry ? <GeometrySummary geometry={geometry} /> : (
          <p className="geometry-empty" aria-live="polite">
            Entre une pagination valide pour recalculer la couverture.
          </p>
        )}

        <ContentPanel
          project={editor.project}
          selected={editor.selected}
          selectedId={editor.selectedId}
          onSelect={editor.setSelectedId}
          onAddText={editor.addText}
          onAddImage={editor.addImage}
          onUpdate={editor.updateElement}
          onResize={editor.resizeElement}
          onChangeRegion={editor.changeRegion}
          onReorder={editor.reorderElement}
          onRemove={editor.removeElement}
          warning={editor.persistenceError ?? selectedWarning}
          spineTextAllowed={geometry?.spineText.allowed ?? false}
        />

        <fieldset className="display-controls">
          <legend>Repères</legend>
          <Toggle checked={showGuides} label="Coupe" onChange={setShowGuides} />
          <Toggle checked={showSafeAreas} label="Zones sûres" onChange={setShowSafeAreas} />
        </fieldset>
      </aside>

      <section className="preview-panel" aria-labelledby="preview-title">
        <header className="preview-heading">
          <h2 id="preview-title">Aperçu</h2>
          {geometry ? <p role="status" aria-live="polite">{geometry.pageCount} pages</p> : null}
        </header>

        <div className="preview-stage">
          {geometry ? (
            <CoverPreview
              geometry={geometry}
              showGuides={showGuides}
              showSafeAreas={showSafeAreas}
              project={editor.project}
              selectedId={editor.selectedId}
              onSelectElement={editor.setSelectedId}
              onMoveElement={editor.moveElement}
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
          <span><i className="legend-swatch" /> Fond perdu</span>
          <span><i className="legend-line legend-line--trim" /> Coupe</span>
          <span><i className="legend-line legend-line--safe" /> Zone sûre</span>
        </div>
      </section>
    </main>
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
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span className="toggle-track" aria-hidden="true"><span /></span>
    </label>
  );
}
