import { useId } from "react";

import type { CoverGeometry, Rectangle } from "../domain/coverGeometry";
import type { LatestCoverProject } from "../project/coverProject";
import { CoverElementLayer } from "./CoverElementLayer";

export interface CoverPreviewProps {
  readonly geometry: CoverGeometry;
  readonly showGuides: boolean;
  readonly showSafeAreas: boolean;
  readonly project?: LatestCoverProject;
  readonly backCompositeDataUrl?: string | null;
  readonly selectedId?: string | null;
  readonly onSelectElement?: (id: string) => void;
  readonly onMoveElement?: (id: string, deltaX: number, deltaY: number) => void;
}

function regionCenter(region: Rectangle): { x: number; y: number } {
  return {
    x: region.x.points + region.width.points / 2,
    y: region.y.points + region.height.points / 2,
  };
}

export function CoverPreview({
  geometry,
  showGuides,
  showSafeAreas,
  project,
  backCompositeDataUrl = null,
  selectedId = null,
  onSelectElement = () => undefined,
  onMoveElement = () => undefined,
}: CoverPreviewProps) {
  const titleId = useId();
  const descriptionId = useId();
  const backCenter = regionCenter(geometry.regions.backCover);
  const spineCenter = regionCenter(geometry.regions.spine);
  const frontCenter = regionCenter(geometry.regions.frontCover);
  const { x, y } = geometry.guides;

  return (
    <figure className="cover-figure" aria-labelledby={`${titleId}-caption`}>
      <div className="cover-canvas">
        <svg
          className="cover-svg"
          viewBox={`0 0 ${geometry.canvas.width.points} ${geometry.canvas.height.points}`}
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-labelledby={`${titleId} ${descriptionId}`}
          data-testid="cover-preview"
        >
          <title id={titleId}>Planche de couverture intégrée pour {geometry.pageCount} pages</title>
          <desc id={descriptionId}>
            Quatrième, dos et première avec fond perdu, coupe et repères optionnels de sécurité.
          </desc>

          <rect
            className="cover-bleed"
            x="0"
            y="0"
            width={geometry.canvas.width.points}
            height={geometry.canvas.height.points}
          />
          <rect className="cover-region cover-region--back" data-region="backCover" {...rectProps(geometry.regions.backCover)} />
          <rect className="cover-region cover-region--spine" data-region="spine" {...rectProps(geometry.regions.spine)} />
          <rect className="cover-region cover-region--front" data-region="frontCover" {...rectProps(geometry.regions.frontCover)} />

          <g className="cover-labels" aria-hidden="true">
            <text x={backCenter.x} y={backCenter.y}>QUATRIÈME</text>
            <text
              x={spineCenter.x}
              y={spineCenter.y}
              transform={`rotate(-90 ${spineCenter.x} ${spineCenter.y})`}
            >
              DOS
            </text>
            <text x={frontCenter.x} y={frontCenter.y}>PREMIÈRE</text>
          </g>

          {backCompositeDataUrl ? (
            <image
              data-testid="back-composite-image"
              href={backCompositeDataUrl}
              x="0"
              y="0"
              width={geometry.regions.backCover.width.points + geometry.bleed.left.points}
              height={geometry.canvas.height.points}
              preserveAspectRatio="none"
            />
          ) : null}

          {project ? (
            <CoverElementLayer
              geometry={geometry}
              project={backCompositeDataUrl ? withoutBackContent(project) : project}
              selectedId={selectedId}
              onSelect={onSelectElement}
              onMove={onMoveElement}
            />
          ) : null}

          {showSafeAreas ? (
            <g className="safe-area-guides" data-testid="safe-area-guides" aria-hidden="true">
              <rect {...rectProps(geometry.safeAreas.backCover)} />
              <rect {...rectProps(geometry.safeAreas.frontCover)} />
              {geometry.spineText.safeArea ? <rect {...rectProps(geometry.spineText.safeArea)} /> : null}
            </g>
          ) : null}

          {showGuides ? (
            <g className="trim-guides" data-testid="trim-guides" aria-hidden="true">
              <line x1={x.backTrimLeft.points} y1="0" x2={x.backTrimLeft.points} y2={geometry.canvas.height.points} />
              <line x1={x.backSpineBoundary.points} y1="0" x2={x.backSpineBoundary.points} y2={geometry.canvas.height.points} />
              <line x1={x.spineFrontBoundary.points} y1="0" x2={x.spineFrontBoundary.points} y2={geometry.canvas.height.points} />
              <line x1={x.frontTrimRight.points} y1="0" x2={x.frontTrimRight.points} y2={geometry.canvas.height.points} />
              <line x1="0" y1={y.trimTop.points} x2={geometry.canvas.width.points} y2={y.trimTop.points} />
              <line x1="0" y1={y.trimBottom.points} x2={geometry.canvas.width.points} y2={y.trimBottom.points} />
            </g>
          ) : null}
        </svg>
      </div>
      <figcaption id={`${titleId}-caption`} className="cover-caption">
        {formatMillimeters(geometry.canvas.width.millimeters)} × {formatMillimeters(geometry.canvas.height.millimeters)} mm
      </figcaption>
    </figure>
  );
}

function withoutBackContent(project: LatestCoverProject): LatestCoverProject {
  return { ...project, content: { ...project.content, backCover: [] } };
}

function rectProps(rectangle: Rectangle) {
  return {
    x: rectangle.x.points,
    y: rectangle.y.points,
    width: rectangle.width.points,
    height: rectangle.height.points,
  };
}

function formatMillimeters(value: number): string {
  return value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}
