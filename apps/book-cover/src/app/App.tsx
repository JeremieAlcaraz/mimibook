import { useEffect, useMemo, useState } from "react";

import { computeCoverGeometry } from "../domain/coverGeometry";
import { diagnoseCompositionFrame } from "../domain/compositionDiagnostics";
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
import { loadCoverWorkspace, type DeclarativeCoverRegistry, type LoadedCoverWorkspace } from "../project/coverRegistry";
import { useCoverEditor } from "./useCoverEditor";

const PROFILE_ID = LULU_POCKETBOOK_PAPERBACK_PROFILE_ID;
/** Initial demo value bound to the audited Lulu reference, never used as a geometry constant. */
const AUDITED_REFERENCE_PAGE_COUNT = "204";

interface BookCoverContextPayload {
  readonly registry: DeclarativeCoverRegistry;
  readonly interiorFingerprint: LoadedCoverWorkspace["project"]["interior"]["fingerprint"];
  readonly assets: Readonly<Record<string, string>>;
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

export function App() {
  const profile = getLayoutProfile(PROFILE_ID);
  const [pageCountValue, setPageCountValue] = useState(AUDITED_REFERENCE_PAGE_COUNT);
  const [showGuides, setShowGuides] = useState(true);
  const [showSafeAreas, setShowSafeAreas] = useState(true);
  const [workspace, setWorkspace] = useState<Pick<LoadedCoverWorkspace, "project" | "panels"> | undefined>();
  const [contextError, setContextError] = useState<string | null>(null);
  const editor = useCoverEditor(workspace);

  useEffect(() => {
    const contextUrl = import.meta.env.VITE_BOOK_COVER_CONTEXT_URL;
    if (!contextUrl) return;
    let cancelled = false;
    fetch(contextUrl)
      .then(async (response) => {
        if (!response.ok) throw new Error(`Impossible de charger le contexte Book Cover (${response.status}).`);
        return response.json() as Promise<BookCoverContextPayload>;
      })
      .then(async (context) => {
        const loaded = await loadCoverWorkspace(context.registry, {
          readBytes: async (path) => {
            const encoded = context.assets[path];
            if (!encoded) throw new Error(`Asset absent du contexte Book Cover: ${path}`);
            return decodeBase64(encoded);
          },
        }, context.interiorFingerprint);
        if (!cancelled) {
          setWorkspace(loaded);
          setPageCountValue(String(loaded.project.interior.fingerprint.pageCount));
          setContextError(null);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) setContextError(error instanceof Error ? error.message : String(error));
      });
    return () => { cancelled = true; };
  }, []);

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
      : selectedLayout?.warnings.includes("reserved-area-overlap")
        ? "Cet élément chevauche une zone réservée."
        : null;
  const selectedDiagnostic = geometry && editor.selected
    ? diagnoseCompositionFrame(editor.selected.element.frame, editor.selected.region, geometry)
    : null;

  return (
    <main className="workspace">
      <aside className="control-panel" aria-label="Paramètres de couverture">
        <header className="tool-heading">
          <h1>Couverture</h1>
          <p>Lulu Pocket Book · Perfect Bound</p>
          {workspace ? <p role="status">Livre actif : {workspace.project.projectId.replace(/-cover$/, "")}</p> : null}
          {contextError ? <p role="alert">{contextError}</p> : null}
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
          warning={editor.persistenceError ?? contextError ?? selectedWarning}
          spineTextAllowed={geometry?.spineText.allowed ?? false}
        />

        {selectedDiagnostic ? (
          <section className="frame-diagnostic" aria-label="Mesures du bloc sélectionné">
            <h2>Mesures · TrimBox</h2>
            <p>{formatFrame(selectedDiagnostic.percent, "%")}</p>
            <p>{formatFrame(selectedDiagnostic.millimeters, "mm")}</p>
            <p>{formatFrame(selectedDiagnostic.points, "pt")}</p>
          </section>
        ) : null}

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

function formatFrame(
  frame: Readonly<{ x: number; y: number; width: number; height: number }>,
  unit: string,
): string {
  return `x ${frame.x.toFixed(1)} ${unit} · y ${frame.y.toFixed(1)} ${unit} · ${frame.width.toFixed(1)} × ${frame.height.toFixed(1)} ${unit}`;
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
