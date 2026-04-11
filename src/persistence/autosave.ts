/**
 * OPFS Autosave implementation
 */

const AUTOSAVE_PATH = 'autosave.sdjson';

export const autosaveProject = async (doc: any) => {
  try {
    const root = await navigator.storage.getDirectory();
    const fileHandle = await root.getFileHandle(AUTOSAVE_PATH, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(JSON.stringify(doc));
    await writable.close();
    console.log('Autosaved to OPFS');
  } catch (err) {
    console.error('Autosave failed', err);
  }
};

export const loadAutosave = async () => {
  try {
    const root = await navigator.storage.getDirectory();
    const fileHandle = await root.getFileHandle(AUTOSAVE_PATH);
    const file = await fileHandle.getFile();
    const content = await file.text();
    return JSON.parse(content);
  } catch (err) {
    return null;
  }
};
