export const VISIBLE_CONTEXT_LIMITS = Object.freeze({
  visibleText: 6000,
  selectedText: 2000,
  sourceBlockIds: 12,
});

const cleanText = (value) => String(value || '').replace(/\s+/g, ' ').trim();
const truncate = (value, limit) => cleanText(value).slice(0, limit);
const validBlockId = (value) => typeof value === 'string' && /^[A-Za-z0-9._:-]{1,160}$/.test(value);

export function selectPrimaryVisiblePage(entries) {
  return [...entries]
    .filter(entry => Number.isInteger(entry.pageNumber) && entry.pageNumber > 0 && entry.intersectionRatio > 0)
    .sort((a, b) =>
      b.intersectionRatio - a.intersectionRatio ||
      b.visiblePixels - a.visiblePixels ||
      a.distanceToCenter - b.distanceToCenter ||
      a.pageNumber - b.pageNumber
    )[0]?.pageNumber || null;
}

export function buildVisibleContext({pageNumber, visibleText, selectedText, sourceBlockIds}) {
  const ids = [...new Set((sourceBlockIds || []).filter(validBlockId))].slice(0, VISIBLE_CONTEXT_LIMITS.sourceBlockIds);
  return {
    pageNumber: Number.isInteger(pageNumber) && pageNumber > 0 ? pageNumber : null,
    visibleText: truncate(visibleText, VISIBLE_CONTEXT_LIMITS.visibleText),
    selectedText: truncate(selectedText, VISIBLE_CONTEXT_LIMITS.selectedText),
    sourceBlockIds: ids,
  };
}
