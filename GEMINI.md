# StencilDesigner Implementation Rules

This file documents the core implementation rules and context for AI coding assistants working on the StencilDesigner project. It serves as strict guidance for future development.

## AI Mode & Model Guidelines
- **Planning Mode:** Used for initial research, investigation, and showing implementation plans before executing.
- **Fast Mode:** Used for rapid implementation and iterations without pausing.
- **Gemini 3.1 Pro (High):** Best for architecture design, complex geometric problems, and deep analysis.
- **Gemini 3.1 Pro (Low):** Good for medium-complexity bug fixes and coherence adjustments.
- **Gemini 3 Flash:** Best for straightforward UI implementation, boilerplate generation, and repetitive tasks.
- Note: Do NOT assume automatic model switching. You must propose appropriate models to the user when a switch is beneficial to efficiency.

## Language Rules
- **AI to User Communication:** Japanese ONLY.
- **Project Assets (Code, IDs, Variables, Comments, Filenames, Commits, UI Text):** English ONLY.
- The UI MUST be easy to use for non-native English speakers (use short, simple words, and icons). For example: Open, New, Save, Export, Select, Move, Copy, Delete, Line, Box, Circle, Undo, Config, Layer.

## Architectural Principles & Strict Constraints
1. **NO REINVENTING THE WHEEL:** Do not write custom DXF parsers or custom DXF exporters.
2. **DXF Import:** Must use `dxf-parser`.
3. **DXF/SVG Export:** Must use `Maker.js` (`exporter.toDXF()` / `exporter.toSVG()`).
4. **Boolean Operations:** Must use `polygon-clipping`. Custom boolean logic is strictly forbidden.
5. **No Backend:** This is a browser-only, static-hosting-ready app using Vite + React + TypeScript.
6. **Unified Document Model:** Imported DXF elements and newly drawn elements must share the absolute same internal schema. Do not store raw DXF structures as the source of truth for manipulation. Internal save format is `.sdjson`.
7. **Performance:** Move heavy geometry calculation and DXF parsing into Web Workers using `Comlink`. Main thread is for UI and Paper.js rendering.
8. **KISS, DRY, SRP, YAGNI:** Strongly apply these principles. No premature abstractions, over-engineering, or unnecessary design patterns. Keep it to functions, simple React components, and Zustand hooks.

## Geometrical correctness
1. **Model-Space vs Screen-Space Tolerance:** Differentiate between picking tolerance (pixel) and geometry intersection/merging tolerance (model coordinates).
2. **Closed Loops:** Visual connectedness is not enough. Rebuild closed loops with algorithmic verification.
3. Fillets and offsets must use standard math libraries where possible.

## Workflow Priorities
- Real-world typical workflow: Open an existing mask/stencil DXF, view warnings, retain/modify targets and dummies, delete/modify central pattern, add new arrays, check paths, export DXF.
- Start from existing DXF heavily; drawing from a blank slate is secondary but fully supported step-by-step.

## UI / UX Requirements
- **Title/Header:** Must display `StencilDesigner`.
- **Layout:** Left tools (Select, Line, Box, Circle, etc.), Center canvas, Right panel (Info, Layers, Checks, Load Info).
- **Measurement:** Give coordinates on hover, exact measurements on select. Enable simple numeric edits within the Info Panel. Snapping (object & grid) is required.
- **Safety / Deletion:** Deleting protected elements or large arrays necessitates warnings or clear preview of impact.
- **Undo / Redo:** Robust command history system. 1 intent = 1 undo step.

## File System & Storage
- **Autosave:** Use OPFS.
- **Open / Export / Save Project:** Use File System Access API.

## Testing & Cross-Platform
- Tests: `Vitest` (unit/integration), `Playwright` (e2e workflows), `fast-check` (geometry property tests).
- All tools/scripts must be OS-agnostic (Windows/Linux friendly). Use Node.js script runners over complex bash/powershell chains.

## Git & PRs
- Do NOT commit `.env` or any sensitive files. Do NOT commit OS-generated files, heavy test outputs, local OPFS dumps, or temporary junk. Keep commits logical.
