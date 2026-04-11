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
  const measureStartPoint = useRef<paper.Point | null>(null);
  const measureLine = useRef<paper.Path.Line | null>(null);

  const getSnapOptions = () => ({
    gridSnap,
    gridSize,
    objectSnap,
    tolerance: 10 / (store.zoom || 1)
  });

  // Initialize
  useEffect(() => {
    if (!canvasRef.current) return;
    
    if (!projectInitialized.current) {
      paper.setup(canvasRef.current);
      toolRef.current = new paper.Tool();
      projectInitialized.current = true;
    }
    
    const tool = toolRef.current!;

    tool.onMouseMove = (event: paper.ToolEvent) => {
      const snap = findSnapPoint(event.point, getSnapOptions());
      setCursorCoords({ x: snap ? snap.point.x : event.point.x, y: snap ? snap.point.y : event.point.y });
      
      const toolType = useAppStore.getState().activeTool;
      if (toolType === 'measure' && measureStartPoint.current) {
        if (!measureLine.current) {
          measureLine.current = new paper.Path.Line(measureStartPoint.current, event.point);
          measureLine.current.strokeColor = new paper.Color('#3b82f6');
          measureLine.current.dashArray = [4, 4];
        } else {
          measureLine.current.segments[1].point = event.point;
        }
      }
    };

    let tempItem: paper.Item | null = null;
    let startPoint: paper.Point | null = null;

    tool.onMouseDown = (event: paper.ToolEvent) => {
      const toolType = useAppStore.getState().activeTool;
      const snap = findSnapPoint(event.point, getSnapOptions());
      const point = snap ? new paper.Point(snap.point.x, snap.point.y) : event.point;
      startPoint = point;

      if (toolType === 'measure') {
        if (!measureStartPoint.current) {
          measureStartPoint.current = point;
        } else {
          const dist = measureStartPoint.current.getDistance(point);
          const dx = Math.abs(measureStartPoint.current.x - point.x);
          const dy = Math.abs(measureStartPoint.current.y - point.y);
          window.dispatchEvent(new CustomEvent('app-measurement', { detail: { dist, dx, dy } }));
          measureStartPoint.current = null;
          if (measureLine.current) { measureLine.current.remove(); measureLine.current = null; }
        }
        return;
      }
      
      if (toolType === 'select') {
        const hitResult = paper.project.hitTest(event.point, { segments: true, stroke: true, fill: true, tolerance: 5 });
        if (hitResult && hitResult.item?.data?.id) { selectEntity(hitResult.item.data.id, event.modifiers.shift); }
        else if (!event.modifiers.shift) clearSelection();
        return;
      }

      if (['line', 'box', 'circle', 'arc'].includes(toolType)) {
        if (toolType === 'line') tempItem = new paper.Path.Line(point, point);
        else if (toolType === 'box') tempItem = new paper.Path.Rectangle(point, new paper.Size(0, 0));
        else if (toolType === 'circle') tempItem = new paper.Path.Circle(point, 0);
        else if (toolType === 'arc') tempItem = new paper.Path.Arc({ center: point, radius: 0.1, startAngle: 0, endAngle: 180 });
        if (tempItem) { tempItem.strokeColor = new paper.Color('#00ff00'); tempItem.strokeWidth = 1; }
      }
    };

    tool.onMouseDrag = (event: paper.ToolEvent) => {
      const toolType = useAppStore.getState().activeTool;
      if (!tempItem || !startPoint) return;
      const snap = findSnapPoint(event.point, getSnapOptions());
      let currentPoint = snap ? new paper.Point(snap.point.x, snap.point.y) : event.point;

      if (event.modifiers.shift && (toolType === 'line' || toolType === 'box')) {
        const vector = currentPoint.subtract(startPoint);
        vector.angle = Math.round(vector.angle / 45) * 45;
        currentPoint = startPoint.add(vector);
      }

      if (toolType === 'line') (tempItem as paper.Path).segments[1].point = currentPoint;
      else if (toolType === 'box') {
        const rect = new paper.Rectangle(startPoint, currentPoint);
        tempItem.remove(); tempItem = new paper.Path.Rectangle(rect);
        tempItem.strokeColor = new paper.Color('#00ff00');
      } else if (toolType === 'circle') {
        const radius = Math.max(0.1, startPoint.getDistance(currentPoint));
        tempItem.remove(); tempItem = new paper.Path.Circle(startPoint, radius);
        tempItem.strokeColor = new paper.Color('#00ff00');
      } else if (toolType === 'arc') {
        const radius = Math.max(0.1, startPoint.getDistance(currentPoint));
        tempItem.remove(); tempItem = new paper.Path.Arc({ center: startPoint, radius, startAngle: 0, endAngle: 180 });
        tempItem.strokeColor = new paper.Color('#00ff00');
      }
    };

    tool.onMouseUp = (event: paper.ToolEvent) => {
      const toolType = useAppStore.getState().activeTool;
      if (!tempItem || !startPoint) return;
      const snap = findSnapPoint(event.point, getSnapOptions());
      let endPoint = snap ? new paper.Point(snap.point.x, snap.point.y) : event.point;

      if (event.modifiers.shift && (toolType === 'line' || toolType === 'box')) {
        const vector = endPoint.subtract(startPoint);
        vector.angle = Math.round(vector.angle / 45) * 45;
        endPoint = startPoint.add(vector);
      }

      let newEntity: Entity | null = null;
      if (toolType === 'line') {
        newEntity = { id: `line_${Date.now()}`, type: 'line', layer: '0', start: { x: startPoint.x, y: startPoint.y }, end: { x: endPoint.x, y: endPoint.y } };
      } else if (toolType === 'box') {
        const rect = new paper.Rectangle(startPoint, endPoint);
        newEntity = { id: `box_${Date.now()}`, type: 'polyline', layer: '0', vertices: [{ x: rect.left, y: rect.top }, { x: rect.right, y: rect.top }, { x: rect.right, y: rect.bottom }, { x: rect.left, y: rect.bottom }], closed: true };
      } else if (toolType === 'circle') {
        const radius = startPoint.getDistance(endPoint);
        if (radius > 0.1) newEntity = { id: `circle_${Date.now()}`, type: 'circle', layer: '0', center: { x: startPoint.x, y: startPoint.y }, radius };
      } else if (toolType === 'arc') {
        const radius = startPoint.getDistance(endPoint);
        if (radius > 0.1) newEntity = { id: `arc_${Date.now()}`, type: 'arc', layer: '0', center: { x: startPoint.x, y: startPoint.y }, radius, startAngle: 0, endAngle: 180 };
      }
      if (newEntity) executeCommand(new AddEntityCommand(newEntity.id, newEntity, store));
      tempItem.remove(); tempItem = null; startPoint = null;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); undo(); }
      if ((e.ctrlKey || e.metaKey) && e.key === 'y') { e.preventDefault(); redo(); }
      if (e.key === 'Delete' || e.key === 'Backspace') { deleteSelected(); }
    };
    window.addEventListener('keydown', handleKeyDown);

    const canvasEl = canvasRef.current;
    
    // Zoom implementation
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const mousePosition = new paper.Point(e.offsetX, e.offsetY);
      const viewPosition = paper.view.viewToProject(mousePosition);
      
      const factor = 1.1;
      if (e.deltaY < 0) paper.view.zoom *= factor;
      else paper.view.zoom /= factor;
      
      const newViewPosition = paper.view.viewToProject(mousePosition);
      paper.view.center = paper.view.center.add(viewPosition.subtract(newViewPosition));
    };
    canvasEl.addEventListener('wheel', handleWheel, { passive: false });

    // Pan implementation
    let isPanning = false;
    let lastPanPos = { x: 0, y: 0 };

    const handleMouseDown = (e: MouseEvent) => {
      if (e.button === 1 || e.button === 2) { // Middle or Right click
        isPanning = true;
        lastPanPos = { x: e.clientX, y: e.clientY };
      }
    };
    const handleMouseMove = (e: MouseEvent) => {
      if (isPanning) {
        const dx = e.clientX - lastPanPos.x;
        const dy = e.clientY - lastPanPos.y;
        paper.view.center = paper.view.center.subtract(new paper.Point(dx / paper.view.zoom, dy / paper.view.zoom));
        lastPanPos = { x: e.clientX, y: e.clientY };
      }
    };
    const handleMouseUp = (e: MouseEvent) => {
      if (e.button === 1 || e.button === 2) isPanning = false;
    };
    
    canvasEl.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      canvasEl.removeEventListener('wheel', handleWheel);
      canvasEl.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [activeTool, setCursorCoords, undo, redo, gridSnap, gridSize, objectSnap, deleteSelected, clearSelection, selectEntity, executeCommand, store]);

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
        else if (entity.type === 'arc') item = new paper.Path.Arc({ center: [entity.center.x, entity.center.y], radius: entity.radius, startAngle: entity.startAngle, endAngle: entity.endAngle });
        else if (entity.type === 'polyline') item = new paper.Path({ segments: entity.vertices.map(v => [v.x, v.y]), closed: entity.closed });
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
