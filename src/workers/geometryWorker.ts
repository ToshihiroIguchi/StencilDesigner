import * as Comlink from 'comlink';
import DxfParser from 'dxf-parser';
import polygonClipping from 'polygon-clipping';
import type { DrawingDocument, Diagnostics, Entity, Point, PolylineEntity } from '../types/schema';

export class GeometryWorker {
  /**
   * Parse DXF
   */
  public parseDxf(dxfContent: string): { document: DrawingDocument, diagnostics: Diagnostics } {
    const parser = new DxfParser();
    let dxfData: any;
    const diagnostics: Diagnostics = { unsupportedEntityCount: 0, openEdges: 0, invalidGeometries: 0, warnings: [], errors: [] };

    try {
      dxfData = parser.parseSync(dxfContent) as any;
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
      for (const layerName of Object.keys(dxfData.tables.layer.layers)) {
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
        }
      }
    }
    return { document, diagnostics };
  }

  /**
   * Chain lines into polylines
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
   * Calculate total area of closed shapes
   */
  public calculateTotalArea(entities: Entity[]): number {
    let totalArea = 0;
    entities.forEach(ent => {
      if (ent.type === 'circle') {
        totalArea += Math.PI * Math.pow(ent.radius, 2);
      } else if (ent.type === 'polyline' && ent.closed && ent.vertices.length > 2) {
        totalArea += this.calcPolygonArea(ent.vertices);
      }
    });
    return totalArea;
  }

  /**
   * Perform Boolean Subtract (A - B)
   */
  public subtract(subject: PolylineEntity, clipper: PolylineEntity): PolylineEntity[] {
    const subPoly = [subject.vertices.map(v => [v.x, v.y] as [number, number])];
    const clipPoly = [clipper.vertices.map(v => [v.x, v.y] as [number, number])];
    
    const result = polygonClipping.difference(subPoly as any, clipPoly as any);
    
    return result.flat().map((poly, idx) => ({
      id: `${subject.id}_sub_${idx}_${Date.now()}`,
      type: 'polyline' as const,
      layer: subject.layer,
      vertices: poly.map(p => ({ x: p[0], y: p[1] })),
      closed: true
    }));
  }

  /**
   * Offset Entity
   */
  public offset(ent: Entity, distance: number): Entity | null {
    if (ent.type === 'circle') {
      return { ...ent, radius: Math.max(0.001, ent.radius + distance), id: `${ent.id}_off_${Date.now()}` };
    }
    if (ent.type === 'polyline') {
      return this.offsetPolyline(ent, distance);
    }
    return null; 
  }

  private offsetPolyline(polyline: PolylineEntity, distance: number): PolylineEntity {
    const pts = polyline.vertices;
    const len = pts.length;
    if (len < 3 || !polyline.closed) return polyline;

    const newVertices: Point[] = [];
    
    for (let i = 0; i < len; i++) {
        const prev = pts[(i - 1 + len) % len];
        const curr = pts[i];
        const next = pts[(i + 1) % len];

        const v1 = { x: curr.x - prev.x, y: curr.y - prev.y };
        const v2 = { x: next.x - curr.x, y: next.y - curr.y };

        const l1 = Math.sqrt(v1.x*v1.x + v1.y*v1.y);
        const l2 = Math.sqrt(v2.x*v2.x + v2.y*v2.y);
        
        const n1 = { x: v1.x/l1, y: v1.y/l1 };
        const n2 = { x: v2.x/l2, y: v2.y/l2 };
        
        // Left normal: (-y, x)
        const norm1 = { x: -n1.y, y: n1.x };
        const norm2 = { x: -n2.y, y: n2.x };

        let bisector = { x: norm1.x + norm2.x, y: norm1.y + norm2.y };
        let blen = Math.sqrt(bisector.x*bisector.x + bisector.y*bisector.y);
        
        let offsetVec = { x: 0, y: 0 };
        if (blen > 0.0001) {
            bisector.x /= blen;
            bisector.y /= blen;
            
            const dot = bisector.x * norm1.x + bisector.y * norm1.y;
            const length = distance / Math.max(0.01, Math.abs(dot)) * Math.sign(dot);
            
            offsetVec = { x: bisector.x * length, y: bisector.y * length };
        } else {
            offsetVec = { x: norm1.x * distance, y: norm1.y * distance };
        }

        newVertices.push({
            x: curr.x + offsetVec.x,
            y: curr.y + offsetVec.y
        });
    }

    return { ...polyline, id: `${polyline.id}_off_${Date.now()}`, vertices: newVertices };
  }

  /**
   * Apply Fillet (Corner Rounding Approximation)
   */
  public applyFillet(polyline: PolylineEntity, radius: number): PolylineEntity {
    if (polyline.vertices.length < 3) return polyline;
    const newVertices: Point[] = [];
    const pts = polyline.vertices;
    const len = pts.length;
    
    for (let i = 0; i < len; i++) {
      const p1 = pts[(i - 1 + len) % len];
      const p2 = pts[i];
      const p3 = pts[(i + 1) % len];
      
      if (!polyline.closed && (i === 0 || i === len - 1)) {
        newVertices.push(p2);
        continue;
      }
      
      const d1 = this.dist(p2, p1);
      const d2 = this.dist(p2, p3);
      const r = Math.min(radius, d1 / 2.1, d2 / 2.1); // Ensure they don't overlap
      
      if (r < 0.001) {
        newVertices.push(p2);
        continue;
      }

      const pt1 = { x: p2.x + (p1.x - p2.x) * (r / d1), y: p2.y + (p1.y - p2.y) * (r / d1) };
      const pt2 = { x: p2.x + (p3.x - p2.x) * (r / d2), y: p2.y + (p3.y - p2.y) * (r / d2) };
      
      newVertices.push(pt1);
      
      // Simple quadratic curve approximation with 3 segments
      for (let t = 0.25; t < 1; t += 0.25) {
        newVertices.push({
          x: (1-t)*(1-t)*pt1.x + 2*(1-t)*t*p2.x + t*t*pt2.x,
          y: (1-t)*(1-t)*pt1.y + 2*(1-t)*t*p2.y + t*t*pt2.y
        });
      }
      
      newVertices.push(pt2);
    }
    
    return { ...polyline, id: `${polyline.id}_fillet_${Date.now()}`, vertices: newVertices };
  }

  public generateArray(entities: Entity[], countX: number, countY: number, pitchX: number, pitchY: number): Entity[] {
    const result: Entity[] = [];
    entities.forEach(ent => {
      for (let ix = 0; ix < countX; ix++) {
        for (let iy = 0; iy < countY; iy++) {
          if (ix === 0 && iy === 0) continue;
          const offset = { x: ix * pitchX, y: iy * pitchY };
          const newId = `${ent.id}_arr_${ix}_${iy}_${Date.now()}`;
          let newEnt: Entity;
          if (ent.type === 'line') newEnt = { ...ent, id: newId, start: { x: ent.start.x + offset.x, y: ent.start.y + offset.y }, end: { x: ent.end.x + offset.x, y: ent.end.y + offset.y } };
          else if (ent.type === 'circle') newEnt = { ...ent, id: newId, center: { x: ent.center.x + offset.x, y: ent.center.y + offset.y } };
          else if (ent.type === 'polyline') newEnt = { ...ent, id: newId, vertices: ent.vertices.map(v => ({ x: v.x + offset.x, y: v.y + offset.y })) };
          else continue;
          result.push(newEnt);
        }
      }
    });
    return result;
  }

  private calcPolygonArea(vertices: Point[]): number {
    let area = 0;
    for (let i = 0; i < vertices.length; i++) {
        const j = (i + 1) % vertices.length;
        area += vertices[i].x * vertices[j].y;
        area -= vertices[j].x * vertices[i].y;
    }
    return Math.abs(area / 2);
  }

  private dist(p1: Point, p2: Point) { return Math.sqrt(Math.pow(p1.x - p2.x, 2) + Math.pow(p1.y - p2.y, 2)); }
}

if (typeof addEventListener !== 'undefined') {
  Comlink.expose(GeometryWorker);
}
