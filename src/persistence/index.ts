import { DrawingDocument } from '../types/schema';

export const saveProjectFile = async (doc: DrawingDocument) => {
  try {
    // @ts-ignore - File System Access API
    const handle = await window.showSaveFilePicker({
      suggestedName: 'project.sdjson',
      types: [{
        description: 'StencilDesigner Project',
        accept: { 'application/json': ['.sdjson'] },
      }],
    });
    const writable = await handle.createWritable();
    await writable.write(JSON.stringify(doc, null, 2));
    await writable.close();
  } catch (err) {
    if ((err as Error).name !== 'AbortError') {
      console.error('Save failed', err);
    }
  }
};

export const loadProjectFile = async (): Promise<DrawingDocument | null> => {
  try {
    // @ts-ignore - File System Access API
    const [handle] = await window.showOpenFilePicker({
      types: [{
        description: 'StencilDesigner Project',
        accept: { 'application/json': ['.sdjson'] },
      }],
    });
    const file = await handle.getFile();
    const content = await file.text();
    return JSON.parse(content) as DrawingDocument;
  } catch (err) {
    if ((err as Error).name !== 'AbortError') {
      console.error('Load failed', err);
    }
    return null;
  }
};
