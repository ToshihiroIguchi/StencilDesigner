import * as Comlink from 'comlink';
import DxfParser from 'dxf-parser';
import type { DrawingDocument, Diagnostics, Entity, Point, PolylineEntity } from '../types/schema';

export class GeometryWorker {
  /**
   * Parse DXF
   */
  public parseDxf(dxfContent: string): { document: DrawingDocument, diagnostics: Diagnostics } {
    const parser = new DxfParser();
    let dxfData;
    const diagnostics: Diagnostics = { unsupportedEntityCount: 0, openEdges: 0, invalidGeometries: 0, warnings: [], errors: [] };

    try {
      dxfData = parser.parseSync(dxfContent);
    } catch (e) {
      diagnostics.errors.push(`DXF parse error: ${(e as Error).message}`);
      return { document: { version: 1, entities: {}, layers: { '0': { name: '0', visible: true, locked: false } } }, diagnostics };
    }

    const document: DrawingDocument = {
      version: 1,
      entities: {},
      layers: { '0': { name: '0', visible: true, locked: false } }
    };

    if (dxfData.tables?.layer?.layers) {
      for (const [layerName, layerData] of Object.entries(dxfData.tables.layer.layers)) {
        document.layers[layerName] = { name: layerName, visible: true, locked: false };
      }
    }

    if (dxfData.entities) {
      let idCounter = 1;
      for (const ent of dxfData.entities) {
        const id = `dxf_${idCounter++}`;
        const layer = ent.layer || '0';
        switch (ent.type) {
          case 'LINE':
            document.entities[id] = { id, type: 'line', layer, start: { x: ent.vertices[0].x, y: ent.vertices[0].y }, end: { x: ent.vertices[1].x, y: ent.vertices[1].y } };
            break;
          case 'CIRCLE':
            document.entities[id] = { id, type: 'circle', layer, center: { x: ent.center.x, y: ent.center.y }, radius: ent.radius };
            break;
          case 'LWPOLYLINE':
          case 'POLYLINE':
            document.entities[id] = { id, type: 'polyline', layer, vertices: ent.vertices.map((v: any) => ({ x: v.x, y: v.y })), closed: ent.shape || ent.closed || false };
            break;
          default:
            diagnostics.unsupportedEntityCount++;
            diagnostics.warnings.push(`Unsupported entity skipped: ${ent.type}`);
        }
      }
    }
    return { document, diagnostics };
  }

  /**
   * Chain lines into polylines (Moved from main thread)
   */
  public chainEntities(entities: Entity[], tolerance: number = 0.001): PolylineEntity[] {
    const remaining = [...entities].filter(e => e.type === 'line');
    const result: PolylineEntity[] = [];
    let idCounter = 1;

    while (remaining.length > 0) {
      const current = remaining.pop()!;
      let points: Point[] = [(current as any).start, (current as any).end];
      let changed = true;

      while (changed) {
        changed = false;
        for (let i = 0; i < remaining.length; i++) {
          const next = remaining[i] as any;
          const startPt = points[0];
          const endPt = points[points.length - 1];

          if (this.dist(endPt, next.start) < tolerance) { points.push(next.end); remaining.splice(i, 1); changed = true; break; }
          else if (this.dist(endPt, next.end) < tolerance) { points.push(next.start); remaining.splice(i, 1); changed = true; break; }
          else if (this.dist(startPt, next.start) < tolerance) { points.unshift(next.end); remaining.splice(i, 1); changed = true; break; }
          else if (this.dist(startPt, next.end) < tolerance) { points.unshift(next.start); remaining.splice(i, 1); changed = true; break; }
        }
      }

      const isClosed = points.length > 1 && this.dist(points[0], points[points.length - 1]) < tolerance;
      if (isClosed) points.pop();

      result.push({
        id: `chain_${Date.now()}_${idCounter++}`,
        type: 'polyline',
        layer: entities[0].layer || '0',
        vertices: points,
        closed: isClosed
      });
    }
    return result;
  }

  /**
   * Generate Array Copy
   */
  public generateArray(entities: Entity[], countX: number, countY: number, pitchX: number, pitchY: number): Entity[] {
    const result: Entity[] = [];
    entities.forEach(ent => {
      for (let ix = 0; ix < countX; ix++) {
        for (let iy = 0; iy < countY; iy++) {
          if (ix === 0 && iy === 0) continue; // Original
          
          const offset = { x: ix * pitchX, y: iy * pitchY };
          const newId = `${ent.id}_arr_${ix}_${iy}`;
          
          let newEnt: Entity;
          if (ent.type === 'line') {
            newEnt = { ...ent, id: newId, start: { x: ent.start.x + offset.x, y: ent.start.y + offset.y }, end: { x: ent.end.x + offset.x, y: ent.end.y + offset.y } };
          } else if (ent.type === 'circle') {
            newEnt = { ...ent, id: newId, center: { x: ent.center.x + offset.x, y: ent.center.y + offset.y } };
          } else if (ent.type === 'polyline') {
            newEnt = { ...ent, id: newId, vertices: ent.vertices.map(v => ({ x: v.x + offset.x, y: v.y + offset.y })) };
          } else {
             continue;
          }
          result.push(newEnt);
        }
      }
    });
    return result;
  }

  private dist(p1: Point, p2: Point) { return Math.sqrt(Math.pow(p1.x - p2.x, 2) + Math.pow(p1.y - p2.y, 2)); }
}

Comlink.expose(GeometryWorker);
