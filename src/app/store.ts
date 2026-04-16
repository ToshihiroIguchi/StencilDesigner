import { create } from 'zustand';
import type { Entity, DrawingDocument, Diagnostics } from '../types/schema';
import { Command, CompositeCommand, RemoveEntityCommand } from '../commands';
import type { AnalysisResult } from '../geometry/TopologyEngine';

export type ToolType = 'select' | 'line' | 'box' | 'circle' | 'arc' | 'polyline' | 'text' | 'measure';

interface AppState {
  // Document State
  document: DrawingDocument;
  
  // UI / Interaction State
  activeTool: ToolType;
  selectedEntityIds: Set<string>;
  zoom: number;
  pan: { x: number; y: number };
  cursorCoords: { x: number; y: number };
  
  // Settings
  gridSnap: boolean;
  gridSize: number;
  objectSnap: boolean;
  showGrid: boolean;
  
  // Diagnostics & Import Info
  diagnostics: Diagnostics | null;
  
  hudValues: { length?: number; width?: number; height?: number; radius?: number; angle?: number } | null;
  setHudValues: (values: { length?: number; width?: number; height?: number; radius?: number; angle?: number } | null) => void;

  // Analysis Result
  analysisResult: AnalysisResult | null;
  setAnalysisResult: (result: AnalysisResult | null) => void;

  // History State
  undoStack: Command[];
  redoStack: Command[];

  // Actions
  setActiveTool: (tool: ToolType) => void;
  setCursorCoords: (coords: { x: number; y: number }) => void;
  selectEntity: (id: string, multi?: boolean) => void;
  clearSelection: () => void;
  updateZoom: (zoomDelta: number, cursorPt?: { x: number; y: number }) => void;
  setPan: (pan: { x: number; y: number }) => void;
  setGridSettings: (settings: { gridSnap?: boolean, gridSize?: number, objectSnap?: boolean, showGrid?: boolean }) => void;
  
  // Command Actions
  executeCommand: (command: Command) => void;
  undo: () => void;
  redo: () => void;
  
  // Document Actions
  addEntity: (entity: Entity) => void;
  removeEntity: (id: string) => void;
  updateEntity: (id: string, changes: Partial<Entity>) => void;
  loadDocument: (doc: DrawingDocument, diagnostics?: Diagnostics) => void;
  toggleLayerVisibility: (layerName: string) => void;
  toggleLayerLock: (layerName: string) => void;
  deleteSelected: (confirmCallback?: (count: number) => boolean) => void;
}

const initialDocument: DrawingDocument = {
  version: 1,
  entities: {},
  layers: {
    '0': { name: '0', visible: true, locked: false }
  }
};

export const useAppStore = create<AppState>((set) => ({
  document: initialDocument,
  
  activeTool: 'select',
  selectedEntityIds: new Set(),
  zoom: 1,
  pan: { x: 0, y: 0 },
  cursorCoords: { x: 0, y: 0 },
  
  gridSnap: true,
  gridSize: 1.0,
  objectSnap: true,
  showGrid: true,
  
  diagnostics: null,

  hudValues: null,
  setHudValues: (values) => set({ hudValues: values }),

  analysisResult: null,
  setAnalysisResult: (result) => set({ analysisResult: result }),

  undoStack: [],
  redoStack: [],

  setActiveTool: (tool) => set({ activeTool: tool }),
  setCursorCoords: (coords) => set({ cursorCoords: coords }),
  
  selectEntity: (id, multi = false) => set((state) => {
    const newSelection = new Set(multi ? Array.from(state.selectedEntityIds) : []);
    if (newSelection.has(id)) {
      newSelection.delete(id);
    } else {
      newSelection.add(id);
    }
    return { selectedEntityIds: newSelection };
  }),
  
  clearSelection: () => set({ selectedEntityIds: new Set() }),
  
  updateZoom: (zoomDelta) => set((state) => {
    const newZoom = Math.max(0.1, Math.min(state.zoom * zoomDelta, 100));
    return { zoom: newZoom };
  }),
  
  setPan: (pan) => set({ pan }),
  setGridSettings: (settings) => set((state) => ({ ...state, ...settings })),
  
  executeCommand: (command) => set((state) => {
    command.execute();
    return {
      undoStack: [...state.undoStack, command],
      redoStack: []
    };
  }),

  undo: () => set((state) => {
    const newUndoStack = [...state.undoStack];
    const command = newUndoStack.pop();
    if (!command) return state;
    command.undo();
    return {
      undoStack: newUndoStack,
      redoStack: [...state.redoStack, command]
    };
  }),

  redo: () => set((state) => {
    const newRedoStack = [...state.redoStack];
    const command = newRedoStack.pop();
    if (!command) return state;
    command.execute();
    return {
      undoStack: [...state.undoStack, command],
      redoStack: newRedoStack
    };
  }),

  addEntity: (entity) => set((state) => ({
    document: {
      ...state.document,
      entities: { ...state.document.entities, [entity.id]: entity }
    }
  })),

  removeEntity: (id) => set((state) => {
    const newEntities = { ...state.document.entities };
    delete newEntities[id];
    const newSelection = new Set(Array.from(state.selectedEntityIds));
    newSelection.delete(id);
    return {
      document: { ...state.document, entities: newEntities },
      selectedEntityIds: newSelection
    };
  }),

  updateEntity: (id, changes) => set((state) => {
    const entity = state.document.entities[id];
    if (!entity) return state;
    return {
      document: {
        ...state.document,
        entities: {
          ...state.document.entities,
          [id]: { ...entity, ...changes } as Entity
        }
      }
    };
  }),

  loadDocument: (doc, diag) => set({ 
    document: doc, 
    diagnostics: diag || undefined, 
    selectedEntityIds: new Set(), 
    undoStack: [], 
    redoStack: [],
    zoom: 1,
    pan: { x: 0, y: 0 }
  }),

  toggleLayerVisibility: (name) => set((state) => {
    const layer = state.document.layers[name];
    if (!layer) return state;
    return {
      document: {
        ...state.document,
        layers: {
          ...state.document.layers,
          [name]: { ...layer, visible: !layer.visible }
        }
      }
    };
  }),

  toggleLayerLock: (name) => set((state) => {
    const layer = state.document.layers[name];
    if (!layer) return state;
    return {
      document: {
        ...state.document,
        layers: {
          ...state.document.layers,
          [name]: { ...layer, locked: !layer.locked }
        }
      }
    };
  }),

  deleteSelected: (confirmCallback) => set((state) => {
    const selectedIds = Array.from(state.selectedEntityIds);
    if (selectedIds.length === 0) return state;
    
    if (confirmCallback && !confirmCallback(selectedIds.length)) return state;

    const newEntities = { ...state.document.entities };
    selectedIds.forEach(id => delete newEntities[id]);
    
    return {
      document: { ...state.document, entities: newEntities },
      selectedEntityIds: new Set(),
      undoStack: [...state.undoStack, new CompositeCommand('Delete Selected', selectedIds.map(id => new RemoveEntityCommand(id, state)))],
      redoStack: []
    };
  }),
}));
