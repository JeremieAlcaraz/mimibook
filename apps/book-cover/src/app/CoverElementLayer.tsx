import { useRef, type KeyboardEvent, type PointerEvent } from "react";

import type { CoverGeometry } from "../domain/coverGeometry";
import { layoutCoverContent } from "../domain/contentLayout";
import type { LatestCoverProject } from "../project/coverProject";
import type { CoverRegionId } from "../project/coverElements";

interface CoverElementLayerProps {
  readonly geometry: CoverGeometry;
  readonly project: LatestCoverProject;
  readonly selectedId: string | null;
  readonly onSelect: (id: string) => void;
  readonly onMove: (id: string, deltaX: number, deltaY: number) => void;
}

interface DragState {
  readonly id: string;
  readonly region: CoverRegionId;
  readonly clientX: number;
  readonly clientY: number;
}

export function CoverElementLayer({ geometry, project, selectedId, onSelect, onMove }: CoverElementLayerProps) {
  const drag = useRef<DragState | null>(null);
  const assets = new Map(project.assets.map((asset) => [asset.id, asset]));
  const layout = layoutCoverContent(project.content, geometry);

  function pointerDown(event: PointerEvent<SVGGElement>, id: string, region: CoverRegionId): void {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id, region, clientX: event.clientX, clientY: event.clientY };
    onSelect(id);
  }

  function pointerMove(event: PointerEvent<SVGGElement>): void {
    if (!drag.current || drag.current.id !== event.currentTarget.dataset.elementId) return;
    const svg = event.currentTarget.ownerSVGElement;
    if (!svg) return;
    const bounds = svg.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return;
    const region = geometry.regions[drag.current.region];
    const deltaPointsX = (event.clientX - drag.current.clientX) * geometry.canvas.width.points / bounds.width;
    const deltaPointsY = (event.clientY - drag.current.clientY) * geometry.canvas.height.points / bounds.height;
    onMove(drag.current.id, deltaPointsX / region.width.points, deltaPointsY / region.height.points);
    drag.current = { ...drag.current, clientX: event.clientX, clientY: event.clientY };
  }

  function keyDown(event: KeyboardEvent<SVGGElement>, id: string): void {
    const step = event.shiftKey ? 0.05 : 0.01;
    const delta: readonly [number, number] | null = event.key === "ArrowLeft" ? [-step, 0]
      : event.key === "ArrowRight" ? [step, 0]
        : event.key === "ArrowUp" ? [0, -step]
          : event.key === "ArrowDown" ? [0, step]
            : null;
    if (!delta) return;
    event.preventDefault();
    onMove(id, delta[0], delta[1]);
  }

  return (
    <g className="cover-elements" data-testid="cover-elements">
      {layout.map(({ region, element, frame, warnings }) => {
        const centerX = frame.xPoints + frame.widthPoints / 2;
        const centerY = frame.yPoints + frame.heightPoints / 2;
        const selected = selectedId === element.id;
        const asset = element.type === "image" ? assets.get(element.assetId) : null;
        const fontFamily = element.type === "text" ? cssFontFamily(element.fontFamily) : undefined;
        return (
          <g
            key={element.id}
            className={`cover-element${selected ? " cover-element--selected" : ""}${warnings.length ? " cover-element--warning" : ""}`}
            data-element-id={element.id}
            data-region={region}
            role="button"
            tabIndex={0}
            aria-label={`${element.name}, ${regionLabel(region)}`}
            transform={`rotate(${element.rotationDegrees} ${centerX} ${centerY})`}
            onClick={() => onSelect(element.id)}
            onPointerDown={(event) => pointerDown(event, element.id, region)}
            onPointerMove={pointerMove}
            onPointerUp={() => { drag.current = null; }}
            onPointerCancel={() => { drag.current = null; }}
            onKeyDown={(event) => keyDown(event, element.id)}
          >
            {element.type === "reservedArea" ? (
              <rect
                className="reserved-area"
                x={frame.xPoints}
                y={frame.yPoints}
                width={frame.widthPoints}
                height={frame.heightPoints}
                aria-label={element.name}
              />
            ) : element.type === "image" && asset ? (
              <image
                href={asset.dataUrl}
                x={frame.xPoints}
                y={frame.yPoints}
                width={frame.widthPoints}
                height={frame.heightPoints}
                opacity={element.opacity}
                preserveAspectRatio={imagePreserveAspectRatio(element.fit, element.focalPoint)}
              />
            ) : element.type === "text" && region === "spine" ? (
              <text
                className="spine-element-text"
                x={centerX}
                y={centerY}
                opacity={element.opacity}
                fill={element.color}
                fontFamily={fontFamily}
                fontSize={element.fontSizePoints}
                fontStyle={element.fontStyle ?? "normal"}
                fontWeight={element.fontWeight ?? 400}
                letterSpacing={element.letterSpacingPoints ?? 0}
                textAnchor="middle"
                dominantBaseline="central"
                transform={`rotate(-90 ${centerX} ${centerY})`}
              >
                {element.text}
              </text>
            ) : element.type === "text" ? (
              <foreignObject
                x={frame.xPoints}
                y={frame.yPoints}
                width={frame.widthPoints}
                height={frame.heightPoints}
                opacity={element.opacity}
              >
                <div
                  className={`cover-text cover-text--${element.align}`}
                  style={{
                    color: element.color,
                    fontFamily,
                    fontSize: `${element.fontSizePoints}px`,
                    fontStyle: element.fontStyle ?? "normal",
                    fontWeight: element.fontWeight ?? 400,
                    lineHeight: element.lineHeight ?? 1.2,
                    letterSpacing: `${element.letterSpacingPoints ?? 0}px`,
                  }}
                >
                  <span className="cover-text-content">
                    {element.runs?.map((run, index) => (
                      <span
                        key={`${element.id}-run-${index}`}
                        style={{
                          fontStyle: run.fontStyle ?? element.fontStyle ?? "normal",
                          fontWeight: run.fontWeight ?? element.fontWeight ?? 400,
                        }}
                      >
                        {run.text}
                      </span>
                    )) ?? element.text}
                  </span>
                </div>
              </foreignObject>
            ) : null}
            <rect
              className="element-hitbox"
              x={frame.xPoints}
              y={frame.yPoints}
              width={frame.widthPoints}
              height={frame.heightPoints}
            />
          </g>
        );
      })}
    </g>
  );
}

function imagePreserveAspectRatio(
  fit: "contain" | "cover",
  focalPoint: Readonly<{ x: number; y: number }> | undefined,
): string {
  const point = focalPoint ?? { x: 0.5, y: 0.5 };
  const x = point.x < 1 / 3 ? "xMin" : point.x > 2 / 3 ? "xMax" : "xMid";
  const y = point.y < 1 / 3 ? "YMin" : point.y > 2 / 3 ? "YMax" : "YMid";
  return `${x}${y} ${fit === "cover" ? "slice" : "meet"}`;
}

function cssFontFamily(fontFamily: "serif" | "sans" | "lora" | "montserrat" | "kalam"): string {
  if (fontFamily === "lora") return '"Lora", Georgia, serif';
  if (fontFamily === "montserrat") return '"Montserrat", Inter, sans-serif';
  if (fontFamily === "kalam") return '"Kalam", cursive';
  return fontFamily === "serif" ? "Georgia, serif" : "Inter, sans-serif";
}

function regionLabel(region: CoverRegionId): string {
  return region === "frontCover" ? "première" : region === "backCover" ? "quatrième" : "dos";
}
