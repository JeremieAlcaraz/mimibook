import { useRef, useState } from "react";

import type { CoverElement, CoverRegionId } from "../project/coverElements";
import type { LatestCoverProject } from "../project/coverProject";
import type { SelectedCoverElement } from "./useCoverEditor";

interface ContentPanelProps {
  readonly project: LatestCoverProject;
  readonly selected: SelectedCoverElement | null;
  readonly selectedId: string | null;
  readonly onSelect: (id: string | null) => void;
  readonly onAddText: (region: CoverRegionId) => void;
  readonly onAddImage: (region: CoverRegionId, file: File) => Promise<void>;
  readonly onUpdate: (id: string, update: (element: CoverElement) => CoverElement) => void;
  readonly onResize: (id: string, width: number, height: number) => void;
  readonly onChangeRegion: (id: string, region: CoverRegionId) => void;
  readonly onReorder: (id: string, direction: -1 | 1) => void;
  readonly onRemove: (id: string) => void;
  readonly warning: string | null;
  readonly spineTextAllowed: boolean;
}

export function ContentPanel(props: ContentPanelProps) {
  const [targetRegion, setTargetRegion] = useState<CoverRegionId>("frontCover");
  const [fileError, setFileError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const elements = (["backCover", "spine", "frontCover"] as const).flatMap((region) =>
    props.project.content[region].map((element) => ({ region, element })),
  );

  async function importFile(file: File | undefined): Promise<void> {
    if (!file) return;
    try {
      setFileError(null);
      await props.onAddImage(targetRegion, file);
    } catch (error) {
      setFileError(error instanceof Error ? error.message : "Impossible d’importer cette image.");
    } finally {
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  return (
    <section className="content-panel" aria-labelledby="content-title">
      <h2 id="content-title">Contenu</h2>
      <label className="compact-field">
        <span>Ajouter sur</span>
        <select value={targetRegion} onChange={(event) => setTargetRegion(event.target.value as CoverRegionId)}>
          <option value="frontCover">Première</option>
          <option value="spine">Dos</option>
          <option value="backCover">Quatrième</option>
        </select>
      </label>
      <div className="add-actions">
        <button
          type="button"
          disabled={targetRegion === "spine" && !props.spineTextAllowed}
          title={targetRegion === "spine" && !props.spineTextAllowed ? "Le dos est trop étroit pour du texte" : undefined}
          onClick={() => props.onAddText(targetRegion)}
        >
          + Texte
        </button>
        <button type="button" onClick={() => fileInput.current?.click()}>+ Image</button>
        <input
          ref={fileInput}
          className="visually-hidden"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          aria-label="Importer une image"
          onChange={(event) => void importFile(event.target.files?.[0])}
        />
      </div>
      {fileError ? <p className="editor-error" role="alert">{fileError}</p> : null}

      {elements.length > 0 ? (
        <ul className="element-list" aria-label="Éléments de couverture">
          {elements.map(({ region, element }) => (
            <li key={element.id}>
              <button
                type="button"
                className={props.selectedId === element.id ? "element-row element-row--selected" : "element-row"}
                aria-pressed={props.selectedId === element.id}
                onClick={() => props.onSelect(element.id)}
              >
                <span>{element.type === "text" ? "T" : element.type === "image" ? "▧" : "□"}</span>
                <strong>{element.name}</strong>
                <small>{element.role ? `${element.role} · ` : ""}{regionLabel(region)}</small>
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="empty-content">Aucun élément</p>}

      {props.selected ? (
        <ElementInspector
          selected={props.selected}
          warning={props.warning}
          onUpdate={props.onUpdate}
          onResize={props.onResize}
          onChangeRegion={props.onChangeRegion}
          onReorder={props.onReorder}
          onRemove={props.onRemove}
          spineTextAllowed={props.spineTextAllowed}
        />
      ) : null}
    </section>
  );
}

interface InspectorProps {
  readonly selected: SelectedCoverElement;
  readonly warning: string | null;
  readonly onUpdate: ContentPanelProps["onUpdate"];
  readonly onResize: ContentPanelProps["onResize"];
  readonly onChangeRegion: ContentPanelProps["onChangeRegion"];
  readonly onReorder: ContentPanelProps["onReorder"];
  readonly onRemove: ContentPanelProps["onRemove"];
  readonly spineTextAllowed: boolean;
}

function ElementInspector({ selected, warning, onUpdate, onResize, onChangeRegion, onReorder, onRemove, spineTextAllowed }: InspectorProps) {
  const { element, region } = selected;
  return (
    <div className="element-inspector">
      <label className="compact-field">
        <span>Région</span>
        <select value={region} onChange={(event) => onChangeRegion(element.id, event.target.value as CoverRegionId)}>
          <option value="frontCover">Première</option>
          <option value="spine" disabled={element.type === "text" && !spineTextAllowed}>Dos</option>
          <option value="backCover">Quatrième</option>
        </select>
      </label>

      {element.type === "text" ? (
        <>
          <label className="stacked-field">
            <span>Texte</span>
            <textarea
              value={element.text}
              rows={3}
              onChange={(event) => onUpdate(element.id, (current) => current.type === "text" ? { ...current, text: event.target.value } : current)}
            />
          </label>
          <div className="inline-fields">
            <label className="stacked-field">
              <span>Taille</span>
              <input
                type="number"
                min="4"
                max="200"
                value={element.fontSizePoints}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  if (Number.isFinite(value) && value >= 4 && value <= 200) {
                    onUpdate(element.id, (current) => current.type === "text" ? { ...current, fontSizePoints: value } : current);
                  }
                }}
              />
            </label>
            <label className="stacked-field color-field">
              <span>Couleur</span>
              <input
                type="color"
                value={element.color}
                onChange={(event) => onUpdate(element.id, (current) => current.type === "text" ? { ...current, color: event.target.value } : current)}
              />
            </label>
          </div>
        </>
      ) : element.type === "image" ? (
        <label className="compact-field">
          <span>Ajustement</span>
          <select
            value={element.fit}
            onChange={(event) => onUpdate(element.id, (current) => current.type === "image" ? { ...current, fit: event.target.value as "contain" | "cover" } : current)}
          >
            <option value="cover">Remplir</option>
            <option value="contain">Contenir</option>
          </select>
        </label>
      ) : (
        <p className="content-warning">Zone réservée : aucun contenu imprimé.</p>
      )}

      <label className="range-field">
        <span>Largeur</span>
        <input
          type="range"
          min="0.05"
          max="1"
          step="0.01"
          value={element.frame.width}
          onChange={(event) => onResize(element.id, Number(event.target.value), element.frame.height)}
        />
      </label>
      <label className="range-field">
        <span>Hauteur</span>
        <input
          type="range"
          min="0.05"
          max="1"
          step="0.01"
          value={element.frame.height}
          onChange={(event) => onResize(element.id, element.frame.width, Number(event.target.value))}
        />
      </label>

      {warning ? <p className="content-warning" role="status">{warning}</p> : null}
      <div className="element-actions">
        <button type="button" aria-label="Reculer le calque" onClick={() => onReorder(element.id, -1)}>↓</button>
        <button type="button" aria-label="Avancer le calque" onClick={() => onReorder(element.id, 1)}>↑</button>
        <button type="button" className="danger-action" onClick={() => onRemove(element.id)}>Supprimer</button>
      </div>
    </div>
  );
}

function regionLabel(region: CoverRegionId): string {
  return region === "frontCover" ? "Première" : region === "backCover" ? "Quatrième" : "Dos";
}
