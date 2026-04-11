import React, { useEffect, useRef, useState } from 'react';
import { useAppStore } from '../app/store';
import type { ToolType } from '../app/store';
import { MousePointer2, Spline, Square, Circle, FileUp, Save, Search, Settings, FileDown, Undo2, Redo2, Layers, ShieldCheck, Info, FilePlus, Eye, EyeOff, Lock, Unlock, CheckCircle2, Link, Magnet, Copy, Trash2 } from 'lucide-react';
import * as Comlink from 'comlink';
import type { GeometryWorker } from '../workers/geometryWorker';
import { Canvas } from './Canvas';
import { UpdateEntityCommand, CompositeCommand, AddEntityCommand, RemoveEntityCommand } from '../commands';
import { exportToDxf } from '../import-export/exporter';
import { saveProjectFile } from '../persistence';
import { autosaveProject } from '../persistence/autosave';
import '../App.css';

const TOOLS: { id: ToolType; icon: React.ReactNode; label: string }[] = [
  { id: 'select', icon: <MousePointer2 size={20} />, label: 'Select' },
  { id: 'line', icon: <Spline size={20} />, label: 'Line' },
  { id: 'box', icon: <Square size={20} />, label: 'Box' },
  { id: 'circle', icon: <Circle size={20} />, label: 'Circle' },
  { id: 'measure', icon: <Search size={20} />, label: 'Measure' },
];

export const AppLayout: React.FC = () => {
  const store = useAppStore();
  const { 
    activeTool, setActiveTool, loadDocument, document, diagnostics, cursorCoords, 
    selectedEntityIds, executeCommand, undo, redo, undoStack, redoStack,
    toggleLayerVisibility, toggleLayerLock, deleteSelected,
    gridSnap, gridSize, setGridSettings
  } = store;
  
  const [activeTab, setActiveTab] = useState<'info' | 'layer' | 'check'>('info');
  const [arraySettings, setArraySettings] = useState({ countX: 2, countY: 1, pitchX: 10, pitchY: 10 });
  
  const fileInputRef = useRef<HTMLInputElement>(null);
  const workerRef = useRef<Comlink.Remote<GeometryWorker>>();

  useEffect(() => {
    const initWorker = async () => {
      const worker = new Worker(new URL('../workers/geometryWorker.ts', import.meta.url), { type: 'module' });
      const WorkerClass = Comlink.wrap<any>(worker);
      workerRef.current = await new WorkerClass();
    };
    initWorker();
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => autosaveProject(document), 2000);
    return () => clearTimeout(timer);
  }, [document]);

  const handleOpenDxf = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !workerRef.current) return;
    const text = await file.text();
    const result = await workerRef.current.parseDxf(text);
    loadDocument(result.document, result.diagnostics);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const selectedEntities = Array.from(selectedEntityIds).map(id => document.entities[id]).filter(Boolean);

  const handleChainSelected = async () => {
    if (selectedEntities.length < 2 || !workerRef.current) return;
    try {
      const chains = await workerRef.current.chainEntities(selectedEntities);
      if (chains.length > 0) {
        const commands = [
          ...selectedEntities.map(ent => new RemoveEntityCommand(ent.id, store)),
          ...chains.map(ch => new AddEntityCommand(ch.id, ch, store))
        ];
        executeCommand(new CompositeCommand('Chain Entities', commands));
      }
    } catch (err) {
      console.error('Chaining failed', err);
    }
  };

  const handleArrayCopy = async () => {
    if (selectedEntities.length === 0 || !workerRef.current) return;
    try {
      const newEntities = await workerRef.current.generateArray(
        selectedEntities, 
        arraySettings.countX, arraySettings.countY, 
        arraySettings.pitchX, arraySettings.pitchY
      );
      if (newEntities.length > 0) {
        const commands = newEntities.map(ent => new AddEntityCommand(ent.id, ent, store));
        executeCommand(new CompositeCommand('Array Copy', commands));
      }
    } catch (err) {
      console.error('Array Copy failed', err);
    }
  };

  const handleDeleteSelected = () => {
    deleteSelected((count) => {
      const protectedEntities = selectedEntities.filter(e => e.isProtected);
      if (protectedEntities.length > 0) {
        return confirm(`Warning: ${protectedEntities.length} protected entities. Delete anyway?`);
      }
      if (count > 20) return confirm(`Delete ${count} entities?`);
      return true;
    });
  };

  const handleDownloadDxf = () => {
    const dxfContent = exportToDxf(document);
    const blob = new Blob([dxfContent], { type: 'application/dxf' });
    const url = URL.createObjectURL(blob);
    const a = window.document.createElement('a');
    a.href = url; a.download = 'stencil_design.dxf'; a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="app-container">
      <header className="app-header">
        <h1 className="header-title">StencilDesigner</h1>
        
        <div className="header-actions">
          <button className="btn" onClick={() => setGridSettings({ gridSnap: !gridSnap })} title="Grid Snap" style={{color: gridSnap ? 'var(--accent-color)' : 'inherit'}}>
            <Magnet size={16} />
          </button>
          <input type="number" step="0.1" className="input-field" value={gridSize} onChange={(e) => setGridSettings({ gridSize: Number(e.target.value) })} style={{width: 50, padding: '2px 4px'}} title="Grid Size" />
          
          <div style={{ width: '1px', height: '20px', background: 'var(--border-color)', margin: '0 4px' }} />
          
          <button className="btn" onClick={() => { if(confirm('New project?')) loadDocument({version:1, entities:{}, layers:{'0':{name:'0',visible:true,locked:false}}}) }} title="New Project"><FilePlus size={16} /></button>
          <button className="btn" onClick={() => undo()} disabled={undoStack.length === 0} title="Undo (Ctrl+Z)"><Undo2 size={16} /></button>
          <button className="btn" onClick={() => redo()} disabled={redoStack.length === 0} title="Redo (Ctrl+Y)"><Redo2 size={16} /></button>
          <button className="btn" onClick={handleDeleteSelected} disabled={selectedEntityIds.size === 0} title="Delete Selection"><Trash2 size={16} /></button>
          
          <div style={{ width: '1px', height: '20px', background: 'var(--border-color)', margin: '0 4px' }} />
          
          <input type="file" accept=".dxf" ref={fileInputRef} onChange={handleOpenDxf} style={{ display: 'none' }} />
          <button className="btn" onClick={() => fileInputRef.current?.click()} title="Open DXF"><FileUp size={16} /> Open</button>
          <button className="btn" onClick={() => saveProjectFile(document)} title="Save Project (.sdjson)"><Save size={16} /> Save</button>
          <button className="btn primary" onClick={handleDownloadDxf} title="Export DXF"><FileDown size={16} /> Export</button>
        </div>
      </header>

      <div className="main-wrapper">
        <aside className="toolbar">
          {TOOLS.map((t) => (
            <button key={t.id} onClick={() => setActiveTool(t.id)} title={t.label} className={`tool-btn ${activeTool === t.id ? 'active' : ''}`}>
              {t.icon}
            </button>
          ))}
          <div className="toolbar-spacer" />
          <button className="tool-btn" title="Settings"><Settings size={20} /></button>
        </aside>

        <main className="canvas-area">
          <Canvas />
          <div className="coords-overlay">X: {cursorCoords.x.toFixed(3)}, Y: {cursorCoords.y.toFixed(3)}</div>
        </main>

        <aside className="right-panel">
          <div className="panel-tabs">
            <button className={`tab ${activeTab === 'info' ? 'active' : ''}`} onClick={() => setActiveTab('info')} title="Info"><Info size={14} style={{marginRight:4}}/>Info</button>
            <button className={`tab ${activeTab === 'layer' ? 'active' : ''}`} onClick={() => setActiveTab('layer')} title="Layers"><Layers size={14} style={{marginRight:4}}/>Layer</button>
            <button className={`tab ${activeTab === 'check' ? 'active' : ''}`} onClick={() => setActiveTab('check')} title="Checks"><ShieldCheck size={14} style={{marginRight:4}}/>Check</button>
          </div>
          
          <div className="panel-content">
            {activeTab === 'info' && (
              <>
                {selectedEntities.length === 0 ? (
                  <>
                    <h3 className="panel-section-title">Load Info</h3>
                    <div className="info-row"><span className="info-label">Entities</span><span>{Object.keys(document.entities).length}</span></div>
                    <div className="info-row"><span className="info-label">Layers</span><span>{Object.keys(document.layers).length}</span></div>
                  </>
                ) : (
                  <>
                    <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom: 16}}>
                       <h3 className="panel-section-title" style={{margin:0}}>Operations</h3>
                       <button className="btn" onClick={handleDeleteSelected} title="Delete"><Trash2 size={14} /></button>
                    </div>
                    
                    <div style={{display:'flex', gap: 8, marginBottom: 16}}>
                      <button className="btn" style={{flex:1}} onClick={handleChainSelected} title="Chain selected entities (requires 2+ lines)"><Link size={14} /> Chain</button>
                      <button className="btn primary" style={{flex:1}} onClick={handleArrayCopy}><Copy size={14} /> Array</button>
                    </div>

                    <div className="array-config" style={{background: '#333', padding: 10, borderRadius: 4, marginBottom: 20}}>
                      <p style={{fontSize: 11, margin: '0 0 8px 0', color: '#888'}}>ARRAY SETTINGS</p>
                      <div className="prop-row"><span className="prop-label">Count X</span><input type="number" className="input-field" value={arraySettings.countX} onChange={e => setArraySettings({...arraySettings, countX: Number(e.target.value)})} /></div>
                      <div className="prop-row"><span className="prop-label">Count Y</span><input type="number" className="input-field" value={arraySettings.countY} onChange={e => setArraySettings({...arraySettings, countY: Number(e.target.value)})} /></div>
                      <div className="prop-row"><span className="prop-label">Pitch X</span><input type="number" className="input-field" value={arraySettings.pitchX} onChange={e => setArraySettings({...arraySettings, pitchX: Number(e.target.value)})} /></div>
                      <div className="prop-row"><span className="prop-label">Pitch Y</span><input type="number" className="input-field" value={arraySettings.pitchY} onChange={e => setArraySettings({...arraySettings, pitchY: Number(e.target.value)})} /></div>
                    </div>

                    <h3 className="panel-section-title">Selected Properties</h3>
                    {selectedEntities.map(ent => (
                      <div key={ent.id} className="selection-info-group">
                        <div className="info-row"><span className="info-label">Type</span><span>{ent.type}</span></div>
                        <div className="info-row"><span className="info-label">Protected</span><span>{ent.isProtected ? 'Yes' : 'No'}</span></div>
                        <hr className="divider" />
                      </div>
                    ))}
                  </>
                )}
              </>
            )}

            {activeTab === 'layer' && (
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
          </div>
        </aside>
      </div>
    </div>
  );
};
