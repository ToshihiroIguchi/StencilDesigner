import React, { useEffect, useRef } from 'react';
import paper from 'paper';
import { useAppStore } from '../app/store';
import type { Entity } from '../types/schema';
import { AddEntityCommand, UpdateEntityCommand, CompositeCommand } from '../commands';
import * as Comlink from 'comlink';
import type { GeometryWorker } from '../workers/geometryWorker';
import { MANUFACTURING_RULES } from '../geometry/constants';

/**
 * Canvas.tsx: Solid CAD Foundation with Path Support.
 * Strictly follows GEMINI.md: No custom geometric logic.
 */
export const Canvas: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const store = useAppStore();
  const workerRef = useRef<Comlink.Remote<GeometryWorker> | null>(null);
  const analysisDebounceRef = useRef<NodeJS.Timeout | null>(null);
  
  const { 
    document: appDocument, setCursorCoords, executeCommand,
    selectEntity, clearSelection, selectedEntityIds,
    gridSnap, gridSize, objectSnap, showGrid, setHudValues, setGridSettings
  } = store;

  const projectInitialized = useRef(false);
  
  // Drag State Refs to persist across re-renders
  const dragModeRef = useRef<'none' | 'move' | 'resize'>('none');
  const dragHandleRef = useRef<{ id: string, type: string, index?: number } | null>(null);
  const dragStartPosRef = useRef<paper.Point | null>(null);
  const initialEntitiesRef = useRef<Record<string, Entity>>({});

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
    new paper.Layer({ name: 'interactionLayer' });
    new paper.Layer({ name: 'analysisLayer', opacity: 0.6 }); // Analysis results overlay
    new paper.Layer({ name: 'mainLayer' });
    new paper.Layer({ name: 'handleLayer' });

    // Initialize Worker
    const worker = new Worker(new URL('../workers/geometryWorker.ts', import.meta.url), { type: 'module' });
    workerRef.current = Comlink.wrap<GeometryWorker>(worker);
    paper.project.layers.find(l => l.name === 'mainLayer')?.activate();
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

  const toolRef = useRef<paper.Tool | null>(null);

  useEffect(() => {
    if (!projectInitialized.current) return;
    if (!toolRef.current) {
      toolRef.current = new paper.Tool();
    }
    const tool = toolRef.current;
    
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
        const currentDoc = useAppStore.getState().document;
        const zoom = paper.view.zoom;

        // 優先順位 1: Handle (最前面の制御点)
        const handleHit = paper.project.hitTest(e.point, {
          segments: true, stroke: true, fill: true,
          tolerance: 8 / zoom,
          match: (res: any) => res.item.layer.name === 'handleLayer'
        });

        if (handleHit && handleHit.item.data) {
          dragModeRef.current = 'resize';
          dragHandleRef.current = handleHit.item.data;
          dragStartPosRef.current = p;
          const targetId = dragHandleRef.current?.id;
          if (targetId) initialEntitiesRef.current = { [targetId]: { ...currentDoc.entities[targetId] } };
          return;
        }

        // 優先順位 2 & 3: Interaction Layer (Edge > Interior)
        // まず Edge (Stroke) を優先的に探す（細いクリックでも反応するように tolerance を大きく)
        const edgeHit = paper.project.hitTest(e.point, {
          segments: true,
          stroke: true,
          tolerance: 10 / zoom,
          match: (res: any) => res.item.layer.name === 'interactionLayer'
        });

        const hit = edgeHit || paper.project.hitTest(e.point, {
          fill: true,
          tolerance: 0, // 面判定は厳密に
          match: (res: any) => res.item.layer.name === 'interactionLayer'
        });

        if (hit?.item?.data?.id) {
          const id = hit.item.data.id;
          const currentSelectedIds = useAppStore.getState().selectedEntityIds;
          if (!currentSelectedIds.has(id)) {
            selectEntity(id, e.modifiers.shift);
          }
          dragModeRef.current = 'move';
          dragStartPosRef.current = e.point; 
          initialEntitiesRef.current = {};
          useAppStore.getState().selectedEntityIds.forEach(sid => {
            const ent = currentDoc.entities[sid];
            if (ent) initialEntitiesRef.current[sid] = { ...ent };
          });
        } else {
          if (!e.modifiers.shift) clearSelection();
          dragModeRef.current = 'none';
        }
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
      const type = useAppStore.getState().activeTool;
      const p = getSnappedPoint(e.point);

      if (type === 'select') {
        const state = useAppStore.getState();
        const mode = dragModeRef.current;
        if (mode === 'move' && dragStartPosRef.current) {
          const delta = e.point.subtract(dragStartPosRef.current);
          const snappedDeltaX = state.gridSnap ? Math.round(delta.x / state.gridSize) * state.gridSize : delta.x;
          const snappedDeltaY = state.gridSnap ? Math.round(delta.y / state.gridSize) * state.gridSize : delta.y;
          
          Object.keys(initialEntitiesRef.current).forEach(id => {
            const initial = initialEntitiesRef.current[id];
            if (initial.type === 'line') {
              store.updateEntity(id, {
                start: { x: initial.start.x + snappedDeltaX, y: initial.start.y + snappedDeltaY },
                end: { x: initial.end.x + snappedDeltaX, y: initial.end.y + snappedDeltaY }
              });
            } else if (initial.type === 'circle') {
              store.updateEntity(id, {
                center: { x: initial.center.x + snappedDeltaX, y: initial.center.y + snappedDeltaY }
              });
            } else if (initial.type === 'polyline') {
              store.updateEntity(id, {
                vertices: initial.vertices.map(v => ({ x: v.x + snappedDeltaX, y: v.y + snappedDeltaY }))
              });
            }
          });
          setHudValues({ width: snappedDeltaX, height: snappedDeltaY });
        } else if (mode === 'resize' && dragHandleRef.current && dragStartPosRef.current) {
          const id = dragHandleRef.current.id;
          const initial = initialEntitiesRef.current[id];
          if (!initial) return;

          if (initial.type === 'line') {
            if (dragHandleRef.current.index === 0) store.updateEntity(id, { start: { x: p.x, y: p.y } });
            else store.updateEntity(id, { end: { x: p.x, y: p.y } });
          } else if (initial.type === 'circle') {
            if (dragHandleRef.current.index === 0) {
              store.updateEntity(id, { center: { x: p.x, y: p.y } });
            } else {
              const rad = new paper.Point(initial.center.x, initial.center.y).getDistance(p);
              store.updateEntity(id, { radius: rad });
              setHudValues({ radius: rad });
            }
          } else if (initial.type === 'polyline') {
             const newVertices = [...initial.vertices];
             const idx = dragHandleRef.current.index;
             if (idx !== undefined) {
               newVertices[idx] = { x: p.x, y: p.y };
               store.updateEntity(id, { vertices: newVertices });
             }
          }
        }
        return;
      }

      if (!temp || !start) return;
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
      const type = useAppStore.getState().activeTool;
      if (type === 'select') {
        const mode = dragModeRef.current;
        if (mode === 'move') {
          const commands = Object.keys(initialEntitiesRef.current).map(id => {
            const current = useAppStore.getState().document.entities[id];
            return new UpdateEntityCommand(id, current, store, initialEntitiesRef.current[id]);
          });
          if (commands.length > 0) executeCommand(new CompositeCommand('Move Entities', commands));
        } else if (mode === 'resize' && dragHandleRef.current) {
          const id = dragHandleRef.current.id;
          const current = useAppStore.getState().document.entities[id];
          executeCommand(new UpdateEntityCommand(id, current, store, initialEntitiesRef.current[id]));
        }
        dragModeRef.current = 'none';
        dragHandleRef.current = null;
        dragStartPosRef.current = null;
        initialEntitiesRef.current = {};
        setHudValues(null);
        return;
      }

      if (!temp || !start) return;
      const p = getSnappedPoint(e.point);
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
    return () => {
      // The tool is kept in toolRef to avoid recreation
    };
  }, []); // Run only once to setup tool logic

  useEffect(() => {
    if (!projectInitialized.current || !paper.project) return;
    const mainLayer = paper.project.layers.find(l => l.name === 'mainLayer');
    const interactionLayer = paper.project.layers.find(l => l.name === 'interactionLayer');
    if (!mainLayer || !interactionLayer || !paper.view) return;

    mainLayer.activate(); mainLayer.removeChildren();
    interactionLayer.activate(); interactionLayer.removeChildren();

    const zoom = paper.view.zoom;

    Object.entries(appDocument.entities).forEach(([id, ent]) => {
      const isSelected = selectedEntityIds.has(id);
      
      const createItem = () => {
        let path: paper.Item | null = null;
        if (ent.type === 'line') path = new paper.Path.Line([ent.start.x, ent.start.y], [ent.end.x, ent.end.y]);
        else if (ent.type === 'circle') path = new paper.Path.Circle([ent.center.x, ent.center.y], ent.radius);
        else if (ent.type === 'polyline') path = new paper.Path({ segments: ent.vertices.map(v => [v.x, v.y]), closed: ent.closed });
        else if (ent.type === 'path') {
           const p = new paper.Path();
           ent.segments.forEach((seg, i) => {
             if (seg.type === 'line') { if (i === 0) p.moveTo([seg.start.x, seg.start.y]); p.lineTo([seg.end.x, seg.end.y]); }
             else if (seg.type === 'arc') {
               const s = new paper.Point(seg.center.x + Math.cos(seg.startAngle * Math.PI/180) * seg.radius, seg.center.y + Math.sin(seg.startAngle * Math.PI/180) * seg.radius);
               const e = new paper.Point(seg.center.x + Math.cos(seg.endAngle * Math.PI/180) * seg.radius, seg.center.y + Math.sin(seg.endAngle * Math.PI/180) * seg.radius);
               const t = new paper.Point(seg.center.x + Math.cos((seg.startAngle + seg.endAngle)/2 * Math.PI/180) * seg.radius, seg.center.y + Math.sin((seg.startAngle + seg.endAngle)/2 * Math.PI/180) * seg.radius);
               if (i === 0) p.moveTo(s); p.arcTo(t, e);
             }
           });
           if (ent.closed) p.closePath();
           path = p;
        }
        return path;
      };

      // 1. Render Item (Visual)
      mainLayer.activate();
      const visualItem = createItem();
      if (visualItem) {
        visualItem.data = { id };
        visualItem.strokeColor = new paper.Color(isSelected ? '#3b82f6' : '#ffffff');
        visualItem.strokeWidth = isSelected ? 2 : 1;
        visualItem.strokeScaling = false;
        visualItem.visible = appDocument.layers[ent.layer]?.visible ?? true;
      }

      // 2. Interaction Item (Hidden, but hit-testable)
      interactionLayer.activate();
      const pickItem = createItem();
      if (pickItem) {
        pickItem.data = { id, role: 'interaction' };
        pickItem.strokeColor = new paper.Color(0, 0, 0, 0.001); // Almost invisible but exists
        pickItem.strokeWidth = 15 / zoom; // Widened stroke for easier grab
        pickItem.strokeScaling = false;
        // Closed paths get a subtle blue tint for loop-closed feedback
        if ((ent.type === 'circle' || (ent.type === 'polyline' && ent.closed) || (ent.type === 'path' && ent.closed))) {
          pickItem.fillColor = new paper.Color(59, 130, 246, 0.08); // Subtle blue tint
        }
        pickItem.visible = visualItem?.visible ?? true;
      }
    });

    // --- Render Handles (Grips) ---
    const handleLayer = paper.project.layers.find(l => l.name === 'handleLayer');
    if (handleLayer) {
      handleLayer.activate();
      handleLayer.removeChildren();
      const zoom = paper.view.zoom;
      const handleSize = 6 / zoom;

      selectedEntityIds.forEach(id => {
        const ent = appDocument.entities[id];
        if (!ent || appDocument.layers[ent.layer]?.locked) return;

        const points: paper.Point[] = [];
        if (ent.type === 'line') {
          points.push(new paper.Point(ent.start.x, ent.start.y));
          points.push(new paper.Point(ent.end.x, ent.end.y));
        } else if (ent.type === 'circle') {
          points.push(new paper.Point(ent.center.x, ent.center.y));
          points.push(new paper.Point(ent.center.x + ent.radius, ent.center.y));
        } else if (ent.type === 'polyline') {
          ent.vertices.forEach(v => points.push(new paper.Point(v.x, v.y)));
        }

        points.forEach((p, idx) => {
          const rect = new paper.Path.Rectangle({
            center: p,
            size: [handleSize, handleSize],
            fillColor: '#3b82f6',
            strokeColor: '#ffffff',
            strokeWidth: 1 / zoom,
            strokeScaling: false
          });
          rect.data = { id, type: 'grip', index: idx };
        });
      });
    }

    paper.project.layers.find(l => l.name === 'mainLayer')?.activate();
    paper.view.update();
  }, [appDocument.entities, appDocument.layers, selectedEntityIds]);

  // --- Manufacturing Analysis Trigger ---
  useEffect(() => {
    if (!workerRef.current) return;

    if (analysisDebounceRef.current) clearTimeout(analysisDebounceRef.current);
    
    analysisDebounceRef.current = setTimeout(async () => {
      if (!workerRef.current) return;
      const entities = Object.values(appDocument.entities);
      const result = await workerRef.current.analyze(entities, MANUFACTURING_RULES);
      store.setAnalysisResult(result);
    }, 500);

    return () => { if (analysisDebounceRef.current) clearTimeout(analysisDebounceRef.current); };
  }, [appDocument.entities]);

  // --- Render Analysis Overlays ---
  useEffect(() => {
    if (!projectInitialized.current || !paper.project) return;
    const layer = paper.project.layers.find(l => l.name === 'analysisLayer');
    if (!layer) return;

    const result = store.analysisResult;
    layer.activate();
    layer.removeChildren();

    if (result) {
      // 1. Dropped Islands (CRITICAL ERROR) - Red Crosshatch
      result.islands.forEach(pts => {
        const p = new paper.Path(pts.map(pt => [pt.x, pt.y]));
        p.closed = true;
        p.fillColor = new paper.Color('#ef4444');
        p.opacity = 0.5;
        p.strokeColor = new paper.Color('#ff0000');
        p.strokeWidth = 2;
        p.strokeScaling = false;
      });

      // 2. Narrow Gaps (CRITICAL ERROR) - Red Highlight/Glow
      result.narrowGaps.forEach(pts => {
        const p = new paper.Path(pts.map(pt => [pt.x, pt.y]));
        p.closed = true;
        p.fillColor = new paper.Color('#ef4444');
        p.opacity = 0.7; // Higher visibility for gap fusion
        p.strokeColor = new paper.Color('#ffffff');
        p.strokeWidth = 1;
        p.strokeScaling = false;
      });

      // 3. Weak Bridges (WARNING) - Yellow
      result.weakBridges.forEach(pts => {
        const p = new paper.Path(pts.map(pt => [pt.x, pt.y]));
        p.closed = true;
        p.fillColor = new paper.Color('#eab308');
        p.opacity = 0.4;
        p.strokeColor = new paper.Color('#eab308');
        p.strokeWidth = 1;
        p.strokeScaling = false;
      });
    }

    paper.project.layers.find(l => l.name === 'mainLayer')?.activate();
    paper.view.update();
  }, [store.analysisResult]);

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
