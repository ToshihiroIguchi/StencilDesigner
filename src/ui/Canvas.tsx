import React, { useEffect, useRef } from 'react';
import paper from 'paper';
import { useAppStore } from '../app/store';
import type { Entity } from '../types/schema';
import { AddEntityCommand } from '../commands';
import { findSnapPoint } from '../geometry/snapping';

export const Canvas: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const store = useAppStore();
  const { 
    document, setCursorCoords, activeTool, executeCommand, undo, redo, 
    selectEntity, clearSelection, selectedEntityIds, deleteSelected,
    gridSnap, gridSize, objectSnap
  } = store;
  
  const itemsRef = useRef<Map<string, paper.Item>>(new Map());
  const projectInitialized = useRef(false);
  const toolRef = useRef<paper.Tool | null>(null);

  const getSnapOptions = () => ({
    gridSnap,
    gridSize,
    objectSnap,
    tolerance: 10 / (store.zoom || 1)
  });

  // Initialize
  useEffect(() => {
    if (!canvasRef.current || projectInitialized.current) return;
    paper.setup(canvasRef.current);
    projectInitialized.current = true;
    const tool = new paper.Tool();
    toolRef.current = tool;

    tool.onMouseMove = (event: paper.ToolEvent) => {
      const snap = findSnapPoint(event.point, getSnapOptions());
      setCursorCoords({ x: snap ? snap.point.x : event.point.x, y: snap ? snap.point.y : event.point.y });
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); undo(); }
      if ((e.ctrlKey || e.metaKey) && e.key === 'y') { e.preventDefault(); redo(); }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        const state = useAppStore.getState();
        if (state.selectedEntityIds.size > 0) {
          deleteSelected((count) => {
            const selectedEnts = Array.from(state.selectedEntityIds).map(id => state.document.entities[id]);
            const hasProtected = selectedEnts.some(ent => ent?.isProtected);
            if (hasProtected) return confirm('Delete protected elements?');
            if (count > 20) return confirm(`Delete ${count} elements?`);
            return true;
          });
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [setCursorCoords, undo, redo, gridSnap, gridSize, objectSnap, deleteSelected]);

  // Handle Tool Operations
  useEffect(() => {
    if (!toolRef.current) return;
    const tool = toolRef.current;
    let tempItem: paper.Item | null = null;
    let startPoint: paper.Point | null = null;

    tool.onMouseDown = (event: paper.ToolEvent) => {
      const toolType = useAppStore.getState().activeTool;
      const snap = findSnapPoint(event.point, getSnapOptions());
      startPoint = snap ? new paper.Point(snap.point.x, snap.point.y) : event.point;

      if (toolType === 'select') {
        const hitResult = paper.project.hitTest(event.point, { segments: true, stroke: true, fill: true, tolerance: 5 });
        if (hitResult && hitResult.item?.data?.id) { selectEntity(hitResult.item.data.id, event.modifiers.shift); }
        else if (!event.modifiers.shift) clearSelection();
        return;
      }

      if (['line', 'box', 'circle'].includes(toolType)) {
        if (toolType === 'line') tempItem = new paper.Path.Line(startPoint, startPoint);
        else if (toolType === 'box') tempItem = new paper.Path.Rectangle(startPoint, new paper.Size(0, 0));
        else if (toolType === 'circle') tempItem = new paper.Path.Circle(startPoint, 0);
        if (tempItem) { tempItem.strokeColor = new paper.Color('#00ff00'); tempItem.strokeWidth = 1; }
      }
    };

    tool.onMouseDrag = (event: paper.ToolEvent) => {
      const toolType = useAppStore.getState().activeTool;
      if (!tempItem || !startPoint) return;
      const snap = findSnapPoint(event.point, getSnapOptions());
      const currentPoint = snap ? new paper.Point(snap.point.x, snap.point.y) : event.point;

      if (toolType === 'line') (tempItem as paper.Path).segments[1].point = currentPoint;
      else if (toolType === 'box') {
        const rect = new paper.Rectangle(startPoint, currentPoint);
        tempItem.remove(); tempItem = new paper.Path.Rectangle(rect);
        tempItem.strokeColor = new paper.Color('#00ff00');
      } else if (toolType === 'circle') {
        const radius = startPoint.getDistance(currentPoint);
        tempItem.remove(); tempItem = new paper.Path.Circle(startPoint, radius);
        tempItem.strokeColor = new paper.Color('#00ff00');
      }
    };

    tool.onMouseUp = (event: paper.ToolEvent) => {
      const toolType = useAppStore.getState().activeTool;
      if (!tempItem || !startPoint) return;
      const snap = findSnapPoint(event.point, getSnapOptions());
      const endPoint = snap ? new paper.Point(snap.point.x, snap.point.y) : event.point;
      let newEntity: Entity | null = null;
      if (toolType === 'line') {
        newEntity = { id: `line_${Date.now()}`, type: 'line', layer: '0', start: { x: startPoint.x, y: startPoint.y }, end: { x: endPoint.x, y: endPoint.y } };
      } else if (toolType === 'box') {
        const rect = new paper.Rectangle(startPoint, endPoint);
        newEntity = { id: `box_${Date.now()}`, type: 'polyline', layer: '0', vertices: [{ x: rect.left, y: rect.top }, { x: rect.right, y: rect.top }, { x: rect.right, y: rect.bottom }, { x: rect.left, y: rect.bottom }], closed: true };
      } else if (toolType === 'circle') {
        const radius = startPoint.getDistance(endPoint);
        if (radius > 0.1) newEntity = { id: `circle_${Date.now()}`, type: 'circle', layer: '0', center: { x: startPoint.x, y: startPoint.y }, radius };
      }
      if (newEntity) executeCommand(new AddEntityCommand(newEntity.id, newEntity, store));
      tempItem.remove(); tempItem = null; startPoint = null;
    };
  }, [activeTool, executeCommand, selectEntity, clearSelection, store, gridSnap, gridSize, objectSnap]);

  // Sync Data -> View
  useEffect(() => {
    if (!projectInitialized.current) return;
    paper.project.activate();
    const currentEntityIds = new Set(Object.keys(document.entities));
    for (const [id, item] of itemsRef.current.entries()) {
      if (!currentEntityIds.has(id)) { item.remove(); itemsRef.current.delete(id); }
    }
    for (const [id, entity] of Object.entries(document.entities)) {
      let item = itemsRef.current.get(id);
      const layer = document.layers[entity.layer] || { visible: true };
      const isSelected = selectedEntityIds.has(id);
      if (!item) {
        if (entity.type === 'line') item = new paper.Path.Line([entity.start.x, entity.start.y], [entity.end.x, entity.end.y]);
        else if (entity.type === 'circle') item = new paper.Path.Circle([entity.center.x, entity.center.y], entity.radius);
        else if (entity.type === 'polyline') item = new paper.Path({ segments: entity.vertices.map(v => [v.x, v.y]), closed: entity.closed });
        else if (entity.type === 'text') {
           item = new paper.PointText([entity.insertionPoint.x, entity.insertionPoint.y]);
           (item as paper.PointText).content = entity.content;
           (item as paper.PointText).fontSize = entity.height;
           (item as paper.PointText).fillColor = new paper.Color('#ffffff');
           if (entity.rotation) item.rotate(entity.rotation);
        }
        if (item) { item.data = { id }; itemsRef.current.set(id, item); }
      }
      if (item) {
        item.strokeColor = new paper.Color(isSelected ? '#3b82f6' : '#ffffff');
        item.strokeWidth = isSelected ? 2 : 1;
        item.visible = layer.visible;
      }
    }
    paper.view.update();
  }, [document.entities, document.layers, selectedEntityIds]);

  return (
    <canvas ref={canvasRef} className="main-canvas" style={{ width: '100%', height: '100%', outline: 'none', background: '#0a0a0a' }} onContextMenu={(e) => e.preventDefault()} />
  );
};
