import React, { useEffect, useRef } from 'react';
import paper from 'paper';
import { useAppStore } from '../app/store';
import type { Entity } from '../types/schema';
import { AddEntityCommand } from '../commands';

/**
 * Canvas.tsx: Solid CAD Foundation with Path Support.
 * Strictly follows GEMINI.md: No custom geometric logic.
 */
export const Canvas: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const store = useAppStore();
  
  const { 
    document: appDocument, setCursorCoords, activeTool, executeCommand,
    selectEntity, clearSelection, selectedEntityIds,
    gridSnap, gridSize, objectSnap, showGrid, setHudValues, setGridSettings
  } = store;

  const itemsRef = useRef<Map<string, paper.Item>>(new Map());
  const projectInitialized = useRef(false);

  const getSnappedPoint = (point: paper.Point): paper.Point => {
    if (objectSnap) {
      const hitTolerance = 10 / paper.view.zoom;
      const hit = paper.project.hitTest(point, {
        segments: true,
        stroke: true,
        tolerance: hitTolerance,
        match: (res: paper.HitResult) => res.item.layer.name === 'mainLayer'
      });
      if (hit && hit.type === 'segment') return hit.segment.point;
    }

    if (gridSnap) {
      return new paper.Point(
        Math.round(point.x / gridSize) * gridSize,
        Math.round(point.y / gridSize) * gridSize
      );
    }
    return point;
  };

  const renderGrid = () => {
    if (!projectInitialized.current || !paper.view) return;
    let gridLayer = paper.project.layers.find(l => l.name === 'gridLayer');
    if (!gridLayer) return;

    gridLayer.activate();
    gridLayer.removeChildren();
    if (!showGrid) {
      paper.project.layers.find(l => l.name === 'mainLayer')?.activate();
      return;
    }

    const { left, right, top, bottom } = paper.view.bounds;
    const zoom = paper.view.zoom;
    const base = gridSize;
    const levels = [base * 0.1, base, base * 10, base * 100];
    
    levels.forEach((step) => {
      const pixelSize = step * zoom;
      if (pixelSize < 4) return;
      
      let opacity = 0.15;
      if (pixelSize > 40) opacity = Math.min(0.5, 0.15 + (pixelSize - 40) / 200);
      
      const isBase = Math.abs(step - base) < 0.001;
      const isMajor = step > base;
      const isSub = step < base;
      if (isSub) opacity *= 0.3; 
      if (isMajor) opacity = Math.max(opacity * 2.0, 0.35);
      if (isBase) opacity = Math.max(opacity, 0.25);

      const gridPath = new paper.CompoundPath({
        strokeColor: new paper.Color('#444444'),
        strokeWidth: 1,
        strokeScaling: false,
        guide: true
      });

      // Increase opacity for grey lines to remain visible
      gridPath.opacity = opacity * 1.5;

      const startX = Math.floor(left / step) * step;
      const startY = Math.floor(top / step) * step;

      for (let x = startX; x <= right + step; x += step) {
        gridPath.moveTo(new paper.Point(x, top));
        gridPath.lineTo(new paper.Point(x, bottom));
      }
      for (let y = startY; y <= bottom + step; y += step) {
        gridPath.moveTo(new paper.Point(left, y));
        gridPath.lineTo(new paper.Point(right, y));
      }
    });

    paper.project.layers.find(l => l.name === 'mainLayer')?.activate();
    paper.view.update();
  };

  useEffect(() => {
    if (!canvasRef.current || projectInitialized.current) return;
    paper.setup(canvasRef.current);
    (window as any).paper = paper;
    new paper.Layer({ name: 'gridLayer', locked: true });
    const mainLayer = new paper.Layer({ name: 'mainLayer' });
    mainLayer.activate();
    projectInitialized.current = true;
    const handleResize = () => {
      if (containerRef.current && paper.view) {
        const rect = containerRef.current.getBoundingClientRect();
        paper.view.viewSize = new paper.Size(rect.width, rect.height);
        // Sync initial view state to store
        useAppStore.setState({ 
          zoom: paper.view.zoom, 
          pan: { x: paper.view.center.x, y: paper.view.center.y } 
        });
        renderGrid();
      }
    };
    const observer = new ResizeObserver((_entries: ResizeObserverEntry[]) => {
      handleResize();
    });
    observer.observe(containerRef.current!);
    handleResize();
    return () => { observer.disconnect(); if (paper.project) paper.project.remove(); projectInitialized.current = false; };
  }, []);

  useEffect(() => {
    if (!projectInitialized.current) return;
    const tool = new paper.Tool();
    let temp: paper.Item | null = null;
    let start: paper.Point | null = null;

    tool.onMouseMove = (e: paper.ToolEvent) => {
      const p = getSnappedPoint(e.point);
      setCursorCoords({ x: p.x, y: p.y });
    };

    tool.onMouseDown = (e: paper.ToolEvent) => {
      const p = getSnappedPoint(e.point);
      const type = useAppStore.getState().activeTool;
      start = p;
      if (type === 'select') {
        const hit = paper.project.hitTest(e.point, { segments: true, stroke: true, fill: true, tolerance: 5 / paper.view.zoom });
        if (hit?.item?.data?.id) selectEntity(hit.item.data.id, e.modifiers.shift);
        else if (!e.modifiers.shift) clearSelection();
        return;
      }
      const style = { strokeColor: new paper.Color('#00ff00'), strokeWidth: 1.5, strokeScaling: false };
      if (type === 'line') temp = new paper.Path.Line(p, p);
      else if (type === 'box') temp = new paper.Path.Rectangle(p, new paper.Size(0,0));
      else if (type === 'circle') temp = new paper.Path.Circle(p, 0.001);
      if (temp) { 
        temp.strokeColor = style.strokeColor; 
        temp.strokeWidth = style.strokeWidth;
        temp.strokeScaling = style.strokeScaling;
      }
    };

    tool.onMouseDrag = (e: paper.ToolEvent) => {
      if (!temp || !start) return;
      const p = getSnappedPoint(e.point);
      const type = useAppStore.getState().activeTool;
      if (type === 'line') {
        (temp as paper.Path).segments[1].point = p;
        const dist = start.getDistance(p);
        const angle = Math.atan2(p.y - start.y, p.x - start.x) * 180 / Math.PI;
        setHudValues({ length: dist, angle: angle });
      } else if (type === 'box') {
        temp.remove();
        const w = Math.abs(p.x - start.x);
        const h = Math.abs(p.y - start.y);
        temp = new paper.Path.Rectangle(new paper.Rectangle(start, p));
        temp.strokeColor = new paper.Color('#00ff00'); temp.strokeWidth = 1.5; temp.strokeScaling = false;
        setHudValues({ width: w, height: h });
      } else if (type === 'circle') {
        temp.remove();
        const rad = start.getDistance(p);
        temp = new paper.Path.Circle(start, rad);
        temp.strokeColor = new paper.Color('#00ff00'); temp.strokeWidth = 1.5; temp.strokeScaling = false;
        setHudValues({ radius: rad });
      }
    };

    tool.onMouseUp = (e: paper.ToolEvent) => {
      if (!temp || !start) return;
      const p = getSnappedPoint(e.point);
      const type = useAppStore.getState().activeTool;
      let ent: Entity | null = null;
      if (type === 'line') ent = { id: `line_${Date.now()}`, type: 'line', layer: '0', start: {x:start.x, y:start.y}, end: {x:p.x, y:p.y} };
      else if (type === 'box') {
        const r = new paper.Rectangle(start, p);
        if (Math.abs(r.width) > 0.001) ent = { id: `box_${Date.now()}`, type: 'polyline', layer: '0', vertices: [{x:r.left,y:r.top},{x:r.right,y:r.top},{x:r.right,y:r.bottom},{x:r.left,y:r.bottom}], closed: true };
      } else if (type === 'circle') {
        const rad = start.getDistance(p);
        if (rad > 0.001) ent = { id: `circle_${Date.now()}`, type: 'circle', layer: '0', center: {x:start.x,y:start.y}, radius: rad };
      }
      if (ent) executeCommand(new AddEntityCommand(ent.id, ent, store));
      temp.remove(); temp = null; start = null; setHudValues(null);
    };
    return () => { tool.remove(); };
  }, [activeTool, gridSnap, gridSize, objectSnap, appDocument, selectedEntityIds]);

  useEffect(() => {
    if (!projectInitialized.current || !paper.project) return;
    const layer = paper.project.layers.find(l => l.name === 'mainLayer');
    if (!layer || !paper.view) return;

    layer.activate();
    const ids = new Set(Object.keys(appDocument.entities));
    itemsRef.current.forEach((item, id) => { if (!ids.has(id)) { item.remove(); itemsRef.current.delete(id); } });

    Object.entries(appDocument.entities).forEach(([id, ent]) => {
      let item = itemsRef.current.get(id);
      const isSelected = selectedEntityIds.has(id);
      if (!item) {
        if (ent.type === 'line') item = new paper.Path.Line([ent.start.x, ent.start.y], [ent.end.x, ent.end.y]);
        else if (ent.type === 'circle') item = new paper.Path.Circle([ent.center.x, ent.center.y], ent.radius);
        else if (ent.type === 'arc') {
          const start = new paper.Point(ent.center.x + Math.cos(ent.startAngle * Math.PI/180) * ent.radius, ent.center.y + Math.sin(ent.startAngle * Math.PI/180) * ent.radius);
          const end = new paper.Point(ent.center.x + Math.cos(ent.endAngle * Math.PI/180) * ent.radius, ent.center.y + Math.sin(ent.endAngle * Math.PI/180) * ent.radius);
          const through = new paper.Point(ent.center.x + Math.cos((ent.startAngle + ent.endAngle)/2 * Math.PI/180) * ent.radius, ent.center.y + Math.sin((ent.startAngle + ent.endAngle)/2 * Math.PI/180) * ent.radius);
          item = new paper.Path.Arc(start, through, end);
        } else if (ent.type === 'polyline') item = new paper.Path({ segments: ent.vertices.map(v => [v.x, v.y]), closed: ent.closed });
        else if (ent.type === 'path') {
          const path = new paper.Path();
          ent.segments.forEach((seg, i) => {
            if (seg.type === 'line') {
              if (i === 0) path.moveTo([seg.start.x, seg.start.y]);
              path.lineTo([seg.end.x, seg.end.y]);
            } else if (seg.type === 'arc') {
              const startAngle = seg.startAngle * Math.PI/180;
              const endAngle = seg.endAngle * Math.PI/180;
              const start = new paper.Point(seg.center.x + Math.cos(startAngle) * seg.radius, seg.center.y + Math.sin(startAngle) * seg.radius);
              const end = new paper.Point(seg.center.x + Math.cos(endAngle) * seg.radius, seg.center.y + Math.sin(endAngle) * seg.radius);
              const through = new paper.Point(seg.center.x + Math.cos((startAngle + endAngle)/2) * seg.radius, seg.center.y + Math.sin((startAngle + endAngle)/2) * seg.radius);
              if (i === 0) path.moveTo(start);
              path.arcTo(through, end);
            }
          });
          if (ent.closed) path.closePath();
          item = path;
        }
        if (item) { item.data = { id }; itemsRef.current.set(id, item); }
      }
      if (item) {
        item.strokeColor = new paper.Color(isSelected ? '#3b82f6' : '#ffffff');
        item.strokeWidth = isSelected ? 2 : 1;
        item.strokeScaling = false;
        item.visible = appDocument.layers[ent.layer]?.visible ?? true;
      }
    });
    paper.view.update();
  }, [appDocument.entities, appDocument.layers, selectedEntityIds]);

  useEffect(() => {
    if (!canvasRef.current || !projectInitialized.current) return;
    const handleWheel = (e: WheelEvent) => {
      if (!paper.view) return;
      e.preventDefault();
      const m = new paper.Point(e.offsetX, e.offsetY);
      const old = paper.view.viewToProject(m);
      const factor = 1.1;
      if (e.deltaY < 0) paper.view.zoom *= factor; else paper.view.zoom /= factor;
      const nw = paper.view.viewToProject(m);
      paper.view.center = paper.view.center.add(old.subtract(nw));
      
      // Update store for rulers
      useAppStore.setState({ 
        zoom: paper.view.zoom, 
        pan: { x: paper.view.center.x, y: paper.view.center.y } 
      });
      renderGrid();
    };
    let panning = false; let last = { x: 0, y: 0 };
    const down = (e: MouseEvent) => { if (e.button === 1 || e.button === 2) { panning = true; last = { x: e.clientX, y: e.clientY }; } };
    const move = (e: MouseEvent) => {
      if (panning && paper.view) {
        const d = { x: e.clientX - last.x, y: e.clientY - last.y };
        paper.view.center = paper.view.center.subtract(new paper.Point(d.x / paper.view.zoom, d.y / paper.view.zoom));
        last = { x: e.clientX, y: e.clientY };
        
        // Update store for rulers
        useAppStore.setState({ 
          pan: { x: paper.view.center.x, y: paper.view.center.y } 
        });
        renderGrid();
      }
    };
    const up = () => panning = false;
    canvasRef.current.addEventListener('wheel', handleWheel, { passive: false });
    window.addEventListener('keydown', (e) => { if (e.key === 'g' || e.key === 'G') setGridSettings({ showGrid: !useAppStore.getState().showGrid }); });
    canvasRef.current.addEventListener('mousedown', down);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => {
      if (canvasRef.current) {
        canvasRef.current.removeEventListener('wheel', handleWheel);
        canvasRef.current.removeEventListener('mousedown', down);
      }
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
  }, []);

  useEffect(() => { renderGrid(); }, [showGrid, gridSize, gridSnap]);

  return (
    <div ref={containerRef} className="canvas-area" style={{ width: '100%', height: '100%', overflow: 'hidden', position: 'relative' }}>
      <canvas ref={canvasRef} style={{ width: '100%', height: '100%', outline: 'none', background: '#0a0a0a' }} onContextMenu={(e) => e.preventDefault()} />
    </div>
  );
};
