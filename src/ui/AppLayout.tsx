import { useEffect, useRef, useState } from 'react';
import Ruler from '@scena/react-ruler';
import { useAppStore } from '../app/store';
import type { ToolType } from '../app/store';
import { MousePointer2, Spline, Square, Circle, CircleDashed, FileUp, Save, Settings, FileDown, Undo2, Redo2, Layers, ShieldCheck, Info, FilePlus, Eye, EyeOff, Lock, Unlock, Magnet, Copy, Trash2, Scissors, MoveHorizontal, Ruler as RulerIcon, CornerUpLeft } from 'lucide-react';
import * as Comlink from 'comlink';
import type { GeometryWorker } from '../workers/geometryWorker';
import { Canvas } from './Canvas';
import { AddEntityCommand, RemoveEntityCommand, UpdateEntityCommand, CompositeCommand } from '../commands';
import { exportToDxf, exportToSvg } from '../import-export/exporter';
import { saveProjectFile } from '../persistence';
import { autosaveProject } from '../persistence/autosave';
import '../App.css';

const TOOLS: { id: ToolType; icon: React.ReactNode; label: string }[] = [
  { id: 'select', icon: <MousePointer2 size={20} />, label: 'Select' },
  { id: 'line', icon: <Spline size={20} />, label: 'Line' },
  { id: 'box', icon: <Square size={20} />, label: 'Box' },
  { id: 'circle', icon: <Circle size={20} />, label: 'Circle' },
  { id: 'arc', icon: <CircleDashed size={20} />, label: 'Arc' },
  { id: 'measure', icon: <RulerIcon size={20} />, label: 'Measure' },
];

export const AppLayout: React.FC = () => {
  const store = useAppStore();
  const { 
    activeTool, setActiveTool, loadDocument, document, diagnostics, cursorCoords, 
    selectedEntityIds, executeCommand, undo, redo, undoStack, redoStack,
    toggleLayerVisibility, toggleLayerLock, deleteSelected,
    gridSnap, gridSize, objectSnap, showGrid, setGridSettings,
    hudValues, zoom, pan
  } = store;
  
  const [activeTab, setActiveTab] = useState<'info' | 'layers' | 'checks' | 'loadinfo'>('info');
  const [measurement, setMeasurement] = useState<{ dist: number, dx: number, dy: number } | null>(null);
  const [arraySettings, setArraySettings] = useState({ countX: 2, countY: 1, pitchX: 10, pitchY: 10 });
  const [offsetValue, setOffsetValue] = useState(0.1);
  const [filletValue, setFilletValue] = useState(1.0);
  const [totalArea, setTotalArea] = useState<number | null>(null);
  const [frameArea, setFrameArea] = useState(10000);
  
  const fileInputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const workerRef = useRef<Comlink.Remote<GeometryWorker> | null>(null);

  useEffect(() => {
    const initWorker = async () => {
      const worker = new Worker(new URL('../workers/geometryWorker.ts', import.meta.url), { type: 'module' });
      const WorkerClass = Comlink.wrap<any>(worker);
      workerRef.current = await new (WorkerClass as any)();
    };
    initWorker();
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => autosaveProject(document), 2000);
    return () => clearTimeout(timer);
  }, [document]);

  // Handle cross-component measurement communication via custom event or similar
  // For simplicity, we'll just listen for a store update if we added measurement to store
  // But let's just use window event for now
  useEffect(() => {
    const handleMeasure = (e: any) => setMeasurement(e.detail);
    window.addEventListener('app-measurement', handleMeasure);
    return () => window.removeEventListener('app-measurement', handleMeasure);
  }, []);

  const selectedEntities = Array.from(selectedEntityIds).map(id => document.entities[id]).filter(Boolean);

  const handleOpenDxf = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !workerRef.current) return;
    const text = await file.text();
    const result = await workerRef.current.parseDxf(text);
    loadDocument(result.document, result.diagnostics);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleArrayCopy = async () => {
    if (selectedEntities.length === 0 || !workerRef.current) return;
    const newEntities = await workerRef.current.generateArray(
      selectedEntities, arraySettings.countX, arraySettings.countY, arraySettings.pitchX, arraySettings.pitchY
    );
    if (newEntities.length > 0) {
      executeCommand(new CompositeCommand('Array Copy', newEntities.map(ent => new AddEntityCommand(ent.id, ent, store))));
    }
  };

  const handleOffset = async () => {
    if (selectedEntities.length === 0 || !workerRef.current) return;
    const commands: any[] = [];
    for (const ent of selectedEntities) {
      const result = await workerRef.current.offset(ent, offsetValue);
      if (result) commands.push(new AddEntityCommand(result.id, result, store));
    }
    if (commands.length > 0) executeCommand(new CompositeCommand('Offset', commands));
  };

  const handleFillet = async () => {
    if (selectedEntities.length === 0 || !workerRef.current) return;
    const commands: any[] = [];
    for (const ent of selectedEntities) {
      if (ent.type === 'polyline') {
        const result = await workerRef.current.applyFillet(ent, filletValue);
        if (result) {
          commands.push(new RemoveEntityCommand(ent.id, store));
          commands.push(new AddEntityCommand(result.id, result, store));
        }
      }
    }
    if (commands.length > 0) executeCommand(new CompositeCommand('Fillet', commands));
  };

  const handleSubtract = async () => {
    if (selectedEntities.length !== 2 || !workerRef.current) return;
    const [sub, clip] = selectedEntities as any;
    if (!['polyline', 'circle'].includes(sub.type) || !['polyline', 'circle'].includes(clip.type)) return;
    const results = await workerRef.current.subtract(sub, clip);
    if (results.length > 0) {
      executeCommand(new CompositeCommand('Subtract Shapes', [
         new RemoveEntityCommand(sub.id, store),
         ...results.map(r => new AddEntityCommand(r.id, r, store))
      ]));
    }
  };

  return (
    <div className="app-container">
      <header className="app-header">
        <div className="header-brand">
          <img src="/logo.png" alt="StencilDesigner Logo" className="header-logo" />
          <h1 className="header-title">StencilDesigner</h1>
        </div>
        <div className="header-actions">
          <button className="btn" onClick={() => setGridSettings({ showGrid: !showGrid })} title="Toggle Grid" style={{color: showGrid ? 'var(--accent-color)' : 'inherit'}}>{showGrid ? <Eye size={16} /> : <EyeOff size={16} />}</button>
          <button className="btn" onClick={() => setGridSettings({ gridSnap: !gridSnap })} title="Grid Snap" style={{color: gridSnap ? 'var(--accent-color)' : 'inherit'}}><Magnet size={16} /></button>
          <input type="number" step="0.1" className="input-field" value={gridSize} onChange={(e) => setGridSettings({ gridSize: Number(e.target.value) })} style={{width: 50}} />
          <div className="divider-v" />
          <button className="btn" onClick={() => { if(confirm('New project?')) loadDocument({version:1, entities:{}, layers:{'0':{name:'0',visible:true,locked:false}}}) }}><FilePlus size={16} /></button>
          <button className="btn" onClick={() => undo()} disabled={undoStack.length === 0}><Undo2 size={16} /></button>
          <button className="btn" onClick={() => redo()} disabled={redoStack.length === 0}><Redo2 size={16} /></button>
          <button className="btn" onClick={() => deleteSelected()} disabled={selectedEntityIds.size === 0}><Trash2 size={16} /></button>
          <div className="divider-v" />
          <input type="file" accept=".dxf" ref={fileInputRef} onChange={handleOpenDxf} style={{ display: 'none' }} />
          <button className="btn" onClick={() => fileInputRef.current?.click()}><FileUp size={16} /> Open</button>
          <button className="btn" onClick={() => saveProjectFile(document)}><Save size={16} /> Save</button>
          <button className="btn primary" onClick={() => {
             const dxf = exportToDxf(document);
             const blob = new Blob([dxf], {type:'application/dxf'});
             const url = URL.createObjectURL(blob);
             const a = window.document.createElement('a'); a.href = url; a.download = 'export.dxf'; a.click();
          }}><FileDown size={16} /> DXF</button>
          <button className="btn primary" onClick={() => {
             const svg = exportToSvg(document);
             const blob = new Blob([svg], {type:'image/svg+xml'});
             const url = URL.createObjectURL(blob);
             const a = window.document.createElement('a'); a.href = url; a.download = 'export.svg'; a.click();
          }}><FileDown size={16} /> SVG</button>
        </div>
      </header>

      <div className="main-wrapper">
        <aside className="toolbar">
          {TOOLS.map((t) => (
            <button key={t.id} onClick={() => setActiveTool(t.id)} title={t.label} className={`tool-btn ${activeTool === t.id ? 'active' : ''}`}>{t.icon}</button>
          ))}
          <div className="toolbar-spacer" />
          <button className="tool-btn"><Settings size={20} /></button>
        </aside>

        <main className="canvas-area-wrapper">
          <div className="ruler-corner" />
          <div className="ruler-horizontal">
            <Ruler
              type="horizontal"
              zoom={zoom}
              unit={50}
              scrollPos={-pan.x * zoom + (containerRef.current?.offsetWidth || 0) / 2}
              style={{ display: 'block', width: '100%', height: '100%' }}
              backgroundColor="#111"
              lineColor="#888"
              textColor="#eee"
            />
          </div>
          <div className="ruler-vertical">
            <Ruler
              type="vertical"
              zoom={zoom}
              unit={50}
              scrollPos={-pan.y * zoom + (containerRef.current?.offsetHeight || 0) / 2}
              style={{ display: 'block', width: '100%', height: '100%' }}
              backgroundColor="#111"
              lineColor="#888"
              textColor="#eee"
            />
          </div>
          <div className="canvas-container" ref={containerRef}>
            <Canvas />
            
            {/* Real-time HUD */}
            {hudValues && (
              <div className="hud-overlay" style={{ 
                left: (cursorCoords.x - pan.x) * zoom + (containerRef.current?.offsetWidth || 0) / 2 + 15,
                top: (cursorCoords.y - pan.y) * zoom + (containerRef.current?.offsetHeight || 0) / 2 + 15
              }}>
                {hudValues.length !== undefined && <div>L: {hudValues.length.toFixed(3)} mm</div>}
                {hudValues.angle !== undefined && <div>θ: {hudValues.angle.toFixed(1)}°</div>}
                {hudValues.width !== undefined && <div>W: {hudValues.width.toFixed(3)} mm</div>}
                {hudValues.height !== undefined && <div>H: {hudValues.height.toFixed(3)} mm</div>}
                {hudValues.radius !== undefined && <div>φ: {(hudValues.radius * 2).toFixed(3)} mm</div>}
              </div>
            )}

            {measurement && (
              <div className="measurement-overlay">
                <div style={{fontWeight:'bold', fontSize:12, marginBottom:4}}>Measurement</div>
                <div className="info-row"><span>Distance</span><span>{measurement.dist.toFixed(4)} mm</span></div>
                <div className="info-row"><span>dX</span><span>{measurement.dx.toFixed(4)} mm</span></div>
                <div className="info-row"><span>dY</span><span>{measurement.dy.toFixed(4)} mm</span></div>
                <button className="btn" style={{marginTop:8, width:'100%', padding:'2px'}} onClick={() => setMeasurement(null)}>Clear</button>
              </div>
            )}
          </div>
        </main>

        <aside className="right-panel">
          <div className="panel-tabs">
            <button className={`tab ${activeTab === 'info' ? 'active' : ''}`} onClick={() => setActiveTab('info')}><Info size={14} /> Info</button>
            <button className={`tab ${activeTab === 'layers' ? 'active' : ''}`} onClick={() => setActiveTab('layers')}><Layers size={14} /> Layers</button>
            <button className={`tab ${activeTab === 'checks' ? 'active' : ''}`} onClick={() => setActiveTab('checks')}><ShieldCheck size={14} /> Checks</button>
            <button className={`tab ${activeTab === 'loadinfo' ? 'active' : ''}`} onClick={() => setActiveTab('loadinfo')}><Info size={14} /> Load Info</button>
          </div>
          
          <div className="panel-content">
            {activeTab === 'info' && (
              <>
                {activeTool === 'measure' ? (
                  <div style={{color: 'var(--accent-color)', padding: 10, background: 'rgba(59, 130, 246, 0.1)', borderRadius: 4}}>
                     <p style={{fontWeight: 'bold', margin: '0 0 8px 0'}}>Measure Tool Active</p>
                     <p style={{fontSize: 12}}>Click two points on the canvas to measure the distance between them.</p>
                  </div>
                ) : selectedEntities.length === 0 ? (
                  <div style={{color: '#888', fontSize: 13}}>Select an entity to view properties.</div>
                ) : (
                  <>
                    <h3 className="panel-section-title">Operations</h3>
                    <div style={{display:'flex', gap: 6, marginBottom: 16}}>
                      <button className="btn flex-1" onClick={handleArrayCopy}><Copy size={14} /> Array</button>
                      <button className="btn flex-1" onClick={handleOffset}><MoveHorizontal size={14} /> Offset</button>
                      <button className="btn flex-1" onClick={handleFillet}><CornerUpLeft size={14} /> Fillet</button>
                    </div>
                    {selectedEntities.length === 2 && 
                     ['polyline', 'circle'].includes(selectedEntities[0].type) && 
                     ['polyline', 'circle'].includes(selectedEntities[1].type) && (
                       <button className="btn w-full mb-4" onClick={handleSubtract}><Scissors size={14} /> Subtract</button>
                    )}
                    
                    <div className="prop-group">
                      <p className="group-label">ARRAY SETTINGS</p>
                      <div className="prop-row"><span className="prop-label">Count X/Y</span>
                        <input type="number" className="input-field" value={arraySettings.countX} onChange={e => setArraySettings({...arraySettings, countX: Number(e.target.value)})} style={{width: 40}} />
                        <input type="number" className="input-field" value={arraySettings.countY} onChange={e => setArraySettings({...arraySettings, countY: Number(e.target.value)})} style={{width: 40, marginLeft: 4}} />
                      </div>
                      <div className="prop-row"><span className="prop-label">Pitch X/Y</span>
                        <input type="number" className="input-field" value={arraySettings. pitchX} onChange={e => setArraySettings({...arraySettings, pitchX: Number(e.target.value)})} style={{width: 40}} />
                        <input type="number" className="input-field" value={arraySettings.pitchY} onChange={e => setArraySettings({...arraySettings, pitchY: Number(e.target.value)})} style={{width: 40, marginLeft: 4}} />
                      </div>
                    </div>
                    
                    <div className="prop-group">
                      <p className="group-label">OFFSET / FILLET SETTINGS</p>
                      <div className="prop-row"><span className="prop-label">Offset Dist</span><input type="number" step="0.01" className="input-field" value={offsetValue} onChange={e => setOffsetValue(Number(e.target.value))} /></div>
                      <div className="prop-row"><span className="prop-label">Fillet Radius</span><input type="number" step="0.1" className="input-field" value={filletValue} onChange={e => setFilletValue(Number(e.target.value))} /></div>
                    </div>
                    
                    <h3 className="panel-section-title">Selected Properties</h3>
                    {selectedEntities.length === 1 && selectedEntities.map(ent => (
                      <div key={ent.id} className="selection-info-group">
                        <div className="info-row"><span className="info-label">Type</span><span>{ent.type}</span></div>
                        <div className="info-row">
                          <span className="info-label">Protected</span>
                          <input type="checkbox" checked={ent.isProtected || false} onChange={e => executeCommand(new UpdateEntityCommand(ent.id, { isProtected: e.target.checked }, store))} />
                        </div>
                        
                        {ent.type === 'circle' && (
                          <>
                        <div className="prop-row"><span className="prop-label">Diameter (φ)</span><input type="number" step="0.001" className="input-field" value={ent.radius * 2} onChange={e => executeCommand(new UpdateEntityCommand(ent.id, { radius: Number(e.target.value) / 2 }, store))} /></div>
                        <div className="prop-row"><span className="prop-label">Radius (R)</span><input type="number" step="0.001" className="input-field" value={ent.radius} onChange={e => executeCommand(new UpdateEntityCommand(ent.id, { radius: Number(e.target.value) }, store))} /></div>
                        <div className="prop-row"><span className="prop-label">Area Ratio</span><span style={{color: (ent.radius * 2) / 0.15 < 1.5 ? '#f87171' : '#4ade80', fontWeight: 'bold'}}>{((ent.radius * 2) / 0.15).toFixed(2)}</span></div>
                        <div className="prop-row"><span className="prop-label">Center X</span><input type="number" step="0.001" className="input-field" value={ent.center.x} onChange={e => executeCommand(new UpdateEntityCommand(ent.id, { center: { x: Number(e.target.value), y: ent.center.y } }, store))} /></div>
                        <div className="prop-row"><span className="prop-label">Center Y</span><input type="number" step="0.001" className="input-field" value={ent.center.y} onChange={e => executeCommand(new UpdateEntityCommand(ent.id, { center: { x: ent.center.x, y: Number(e.target.value) } }, store))} /></div>
                          </>
                        )}
                        {ent.type === 'line' && (
                          <>
                        <div className="prop-row"><span className="prop-label">Start X</span><input type="number" step="0.001" className="input-field" value={ent.start.x} onChange={e => executeCommand(new UpdateEntityCommand(ent.id, { start: { x: Number(e.target.value), y: ent.start.y } }, store))} /></div>
                        <div className="prop-row"><span className="prop-label">Start Y</span><input type="number" step="0.001" className="input-field" value={ent.start.y} onChange={e => executeCommand(new UpdateEntityCommand(ent.id, { start: { x: ent.start.x, y: Number(e.target.value) } }, store))} /></div>
                        <div className="prop-row"><span className="prop-label">End X</span><input type="number" step="0.001" className="input-field" value={ent.end.x} onChange={e => executeCommand(new UpdateEntityCommand(ent.id, { end: { x: Number(e.target.value), y: ent.end.y } }, store))} /></div>
                        <div className="prop-row"><span className="prop-label">End Y</span><input type="number" step="0.001" className="input-field" value={ent.end.y} onChange={e => executeCommand(new UpdateEntityCommand(ent.id, { end: { x: ent.end.x, y: Number(e.target.value) } }, store))} /></div>
                          </>
                        )}
                      </div>
                    ))}
                    {selectedEntities.length > 1 && <div className="info-row"><span className="info-label">Multiple selected</span><span>{selectedEntities.length}</span></div>}
                  </>
                )}
              </>
            )}

            {activeTab === 'layers' && (
              <>
                <h3 className="panel-section-title">Layers</h3>
                {Object.values(document.layers).map(layer => (
                  <div key={layer.name} className="info-row" style={{padding: '4px 0', borderBottom: '1px solid var(--border-color)', alignItems: 'center'}}>
                    <span style={{fontSize: 13}}>{layer.name}</span>
                    <div style={{display:'flex', gap: 4}}>
                      <button className="tool-btn" style={{width: 28, height: 28}} onClick={() => toggleLayerVisibility(layer.name)} title="Visibility">{layer.visible ? <Eye size={14} /> : <EyeOff size={14} />}</button>
                      <button className="tool-btn" style={{width: 28, height: 28}} onClick={() => toggleLayerLock(layer.name)} title="Lock">{layer.locked ? <Lock size={14} /> : <Unlock size={14} />}</button>
                    </div>
                  </div>
                ))}
              </>
            )}

            {activeTab === 'checks' && (
              <div className="checks-panel">
                <h3 className="panel-section-title">Connectivity & Strength</h3>
                {!store.analysisResult ? (
                  <div style={{color: '#888', fontSize: 13, padding: 10, textAlign: 'center', border: '1px dashed var(--border-color)', borderRadius: 4}}>
                    Analysis results pending...
                  </div>
                ) : (
                  <div className="diagnostics-summary">
                    {/* 1. Dropped Islands (ERROR) */}
                    <div className="prop-group">
                      <p className="group-label" style={{color: '#ef4444'}}>CRITICAL: DROPPED ISLANDS</p>
                      <div className="info-row">
                        <span className="info-label">Disconnected Components</span>
                        <span style={{color: store.analysisResult.islands.length > 0 ? '#ef4444' : '#4ade80', fontWeight: 'bold'}}>
                          {store.analysisResult.islands.length}
                        </span>
                      </div>
                    </div>

                    {/* 2. Narrow Gaps (ERROR) */}
                    <div className="prop-group">
                      <p className="group-label" style={{color: '#ef4444'}}>CRITICAL: NARROW GAPS (&lt;20μm)</p>
                      <div className="info-row">
                        <span className="info-label">Fused/Touching Areas</span>
                        <span style={{color: store.analysisResult.narrowGaps.length > 0 ? '#ef4444' : '#4ade80', fontWeight: 'bold'}}>
                          {store.analysisResult.narrowGaps.length}
                        </span>
                      </div>
                    </div>

                    {/* 3. Weak Bridges (WARNING) */}
                    <div className="prop-group">
                      <p className="group-label" style={{color: '#eab308'}}>WARNING: WEAK BRIDGES (&lt;20μm)</p>
                      <div className="info-row">
                        <span className="info-label">Strength Risk Areas</span>
                        <span style={{color: store.analysisResult.weakBridges.length > 0 ? '#eab308' : '#4ade80', fontWeight: 'bold'}}>
                          {store.analysisResult.weakBridges.length}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                <h3 className="panel-section-title" style={{marginTop: 24}}>Opening Ratio</h3>
                <div className="prop-group">
                  <div className="prop-row"><span className="prop-label">Total Opening Area</span><span style={{color: 'var(--accent-color)', fontWeight: 'bold'}}>{totalArea ? totalArea.toFixed(3) : '0.000'} mm²</span></div>
                  <div className="prop-row"><span className="prop-label">Frame Area</span><input type="number" className="input-field" value={frameArea} onChange={e => setFrameArea(Number(e.target.value))} /></div>
                  <div className="divider-h" />
                  <div className="prop-row"><span className="prop-label">Opening Ratio</span><span style={{fontSize: 18, color: '#4ade80', fontWeight: 'bold'}}>{totalArea ? ((totalArea / frameArea) * 100).toFixed(4) : '0.0000'} %</span></div>
                </div>
                <button className="btn primary w-full" onClick={async () => {
                   if(workerRef.current) setTotalArea(await workerRef.current.calculateTotalArea(Object.values(document.entities)));
                }} style={{marginTop: 12}}>Recalculate Area</button>
              </div>
            )}

            {activeTab === 'loadinfo' && (
              <div className="load-info-panel">
                <h3 className="panel-section-title">Import / Load Info</h3>
                {!diagnostics ? (
                  <div style={{color: '#888', fontSize: 13, padding: 10, textAlign: 'center', border: '1px dashed var(--border-color)', borderRadius: 4}}>
                    No external file loaded yet.
                  </div>
                ) : (
                  <div className="diagnostics-summary">
                    <div className="prop-group">
                      <p className="group-label">GEOMETRY STATUS</p>
                      <div className="info-row">
                        <span className="info-label">Open Edges</span>
                        <span style={{color: diagnostics.openEdges > 0 ? '#f87171' : '#4ade80', fontWeight: 'bold'}}>
                          {diagnostics.openEdges}
                        </span>
                      </div>
                      <div className="info-row">
                        <span className="info-label">Invalid Figures</span>
                        <span>{diagnostics.invalidGeometries || 0}</span>
                      </div>
                    </div>

                    <div className="prop-group">
                      <p className="group-label">ENTITY STATISTICS</p>
                      <div className="info-row">
                        <span className="info-label">Total Entities</span>
                        <span>{Object.keys(document.entities).length}</span>
                      </div>
                      <div className="info-row">
                        <span className="info-label">Unsupported (Skipped)</span>
                        <span style={{color: diagnostics.unsupportedEntityCount > 0 ? '#fbbf24' : 'inherit'}}>
                          {diagnostics.unsupportedEntityCount}
                        </span>
                      </div>
                    </div>

                    {diagnostics.warnings?.length > 0 && (
                      <div className="diagnostics-log warning" style={{marginTop: 12}}>
                        <p style={{fontWeight: 'bold', fontSize: 11, marginBottom: 4, color: '#fbbf24'}}>WARNINGS</p>
                        {diagnostics.warnings.map((w, i) => <div key={i} className="log-entry" style={{fontSize: 11, color: '#aaa', marginBottom: 2}}>• {w}</div>)}
                      </div>
                    )}

                    {diagnostics.errors?.length > 0 && (
                      <div className="diagnostics-log error" style={{marginTop: 12}}>
                        <p style={{fontWeight: 'bold', fontSize: 11, marginBottom: 4, color: '#f87171'}}>ERRORS</p>
                        {diagnostics.errors.map((e, i) => <div key={i} className="log-entry" style={{fontSize: 11, color: '#aaa', marginBottom: 2}}>• {e}</div>)}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>
      
      <footer className="app-status-bar">
        <div className="status-group">
          <div className="status-item">
            <span className="status-label">L:</span>
            <span className="status-value">{Object.keys(document.entities).length} ent</span>
          </div>
          <div className="status-divider" />
          <div className="status-item">
            <span className="status-label">Cursor</span>
            <span className="status-value accent">X: {cursorCoords.x.toFixed(3)}</span>
            <span className="status-value accent">Y: {cursorCoords.y.toFixed(3)}</span>
          </div>
        </div>

        <div className="status-group">
          <div className="status-item">
            <span className="status-label">Snap:</span>
            <span className="status-value" style={{color: gridSnap ? '#4ade80' : 'var(--text-muted)'}}>{gridSnap ? 'GRID' : 'OFF'}</span>
            <span className="status-value" style={{color: objectSnap ? '#4ade80' : 'var(--text-muted)'}}>{objectSnap ? '/ OBJ' : ''}</span>
            <span className="status-label">({gridSize}mm)</span>
          </div>
          <div className="status-divider" />
          <div className="status-item">
            <span className="status-label">Zoom:</span>
            <span className="status-value">{(zoom * 100).toFixed(0)}%</span>
          </div>
        </div>
      </footer>
    </div>
  );
};
