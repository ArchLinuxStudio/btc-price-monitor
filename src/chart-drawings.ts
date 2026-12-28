// Public drawing API. Internal callers use the model, projection, geometry or store directly.
export {
  drawingAnchorCount, isRangeTool, isFibTimeTool, isFreehand, isMultiPoint, isClosedPolyline, isPathTool, STROKE_POINT_LIMIT,
  DRAWING_TEXT_LIMIT, normalizeDrawingText, isDrawing, type DrawingAnchor, type ChartDrawing, type DrawingTool,
} from "./chart-drawing-model.js";
export {
  drawingAnchorAt, projectDrawingAnchor, projectToolAnchor, translateDrawing, type DrawingView,
} from "./chart-drawing-projection.js";
export {
  DRAWING_STORAGE_PREFIX, DRAWING_JOURNAL_REPO, DRAWING_JOURNAL_PREFIX, drawingJournalPrefix,
  drawingStorageKey, isDrawingTimestamp, drawingDocument, readDrawingSnapshot, isLaterDrawing, DrawingStore,
} from "./chart-drawing-store.js";
export {
  channelCorners, drawingRangeLabel, rangeCorners, fibTimeLevels, drawingPath, drawingSegments, type DrawingSegment,
} from "./chart-drawing-geometry.js";
