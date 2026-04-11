# StencilDesigner

Browser-based 2D CAD optimized for screen printing mask (stencil) design.

## Features
- **DXF Import/Export**: Powered by `dxf-parser` and `Maker.js`.
- **Drawing Tools**: Line, Box (Polyline), Circle, Arc support.
- **Layer Management**: Hide/Show and Lock/Unlock layers.
- **Geometrical Correctness**: Snapping (Endpoint) and loop status indicators.
- **Command History**: Full Undo/Redo support.
- **Performance**: Heavy geometry calculations offloaded to Web Workers via Comlink.
- **Persistence**: Autosave to OPFS and manual Save/Load to `.sdjson`.

## Technology Stack
- **Framework**: Vite + React + TypeScript
- **Rendering**: Paper.js
- **State**: Zustand
- **Geometry**: Maker.js, polygon-clipping, dxf-parser
- **Icons**: Lucide React

## Development
```bash
npm install
npm run dev
```

## Implementation Rules
See `GEMINI.md` for strict architectural guidelines and coding standards.
