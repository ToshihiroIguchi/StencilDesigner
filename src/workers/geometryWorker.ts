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
   * Helper to convert an arc/circle to a high-precision polyline
   */
  private arcToPolyline(center: Point, radius: number, startAngle: number, endAngle: number, tolerance: number = 0.001): Point[] {
    // Chordal Error = R * (1 - cos(theta/2))
    // 0.001 = R * (1 - cos(theta/2))
    // theta = 2 * acos(1 - 0.001/R)
    const sweep = Math.abs(endAngle - startAngle);
    const theta = 2 * Math.acos(1 - Math.min(0.999, tolerance / Math.max(0.01, radius)));
    const segments = Math.max(16, Math.ceil((sweep * (Math.PI / 180)) / theta));
    
    const pts: Point[] = [];
    const step = (endAngle - startAngle) / segments;
    for (let i = 0; i <= segments; i++) {
      const a = (startAngle + step * i) * (Math.PI / 180);
      pts.push({ x: center.x + Math.cos(a) * radius, y: center.y + Math.sin(a) * radius });
    }
    return pts;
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
      } else if (ent.type === 'arc' && ent.radius > 0) {
        // Approximate area contribution if it's treated as a segment
        // For stencil opening ratio, usually we only care about fully closed loops
      }
    });
    return totalArea;
  }

  /**
   * Perform Boolean Subtract (A - B)
   */
  public subtract(subject: PolylineEntity | CircleEntity, clipper: PolylineEntity | CircleEntity): PolylineEntity[] {
    const toPoints = (ent: PolylineEntity | CircleEntity): [number, number][] => {
      if (ent.type === 'circle') {
        return this.arcToPolyline(ent.center, ent.radius, 0, 360).map(p => [p.x, p.y] as [number, number]);
      }
      return ent.vertices.map(v => [v.x, v.y] as [number, number]);
    };

    const subPoly = [toPoints(subject)];
    const clipPoly = [toPoints(clipper)];
    
    try {
      const result = polygonClipping.difference(subPoly as any, clipPoly as any);
      return result.flat().map((poly, idx) => ({
        id: `${subject.id}_sub_${idx}_${Date.now()}`,
        type: 'polyline' as const,
        layer: subject.layer,
        vertices: poly.map(p => ({ x: p[0], y: p[1] })),
        closed: true
      }));
    } catch (e) {
      console.error('Subtraction failed', e);
      return [];
    }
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

    // High precision offset using normal vectors and bisectors
    const newVertices: Point[] = [];
    for (let i = 0; i < len; i++) {
        const prev = pts[(i - 1 + len) % len];
        const curr = pts[i];
        const next = pts[(i + 1) % len];

        const v1 = { x: curr.x - prev.x, y: curr.y - prev.y };
        const v2 = { x: next.x - curr.x, y: next.y - curr.y };

        const l1 = Math.sqrt(v1.x*v1.x + v1.y*v1.y);
        const l2 = Math.sqrt(v2.x*v2.x + v2.y*v2.y);
        
        const n1 = { x: -v1.y/l1, y: v1.x/l1 }; // Left normal
        const n2 = { x: -v2.y/l2, y: v2.x/l2 }; // Left normal

        const dot = n1.x * n2.x + n1.y * n2.y;
        const det = n1.x * n2.y - n1.y * n2.x;
        const angle = Math.atan2(det, dot);

        // Calculate bisector length to maintain exact distance from both segments
        const bisectorLen = distance / Math.cos(angle / 2);
        const bisectorAngle = Math.atan2(n1.y, n1.x) + angle / 2;

        newVertices.push({
            x: curr.x + Math.cos(bisectorAngle) * bisectorLen,
            y: curr.y + Math.sin(bisectorAngle) * bisectorLen
        });
    }

    return { ...polyline, id: `${polyline.id}_off_${Date.now()}`, vertices: newVertices };
  }

  /**
   * Apply Fillet (Corner Rounding)
   * Replacing rough approximation with high-precision arc-based segments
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
      
      const v1 = { x: p1.x - p2.x, y: p1.y - p2.y };
      const v2 = { x: p3.x - p2.x, y: p3.y - p2.y };
      const d1 = this.dist(p1, p2);
      const d2 = this.dist(p3, p2);
      
      // Calculate angle between segments to find contact points
      const angle = Math.acos((v1.x*v2.x + v1.y*v2.y) / (d1 * d2));
      const filletDist = radius / Math.tan(angle / 2);
      
      const r = Math.min(radius, d1 * 0.45, d2 * 0.45);
      const actualFilletDist = r / Math.tan(angle / 2);

      const pt1 = { x: p2.x + v1.x * (actualFilletDist / d1), y: p2.y + v1.y * (actualFilletDist / d1) };
      const pt2 = { x: p2.x + v2.x * (actualFilletDist / d2), y: p2.y + v2.y * (actualFilletDist / d2) };
      
      // Calculate arc center for high-precision segment generation
      const bisectorLen = Math.sqrt(r*r + actualFilletDist*actualFilletDist);
      const bisectorVec = { x: (v1.x/d1 + v2.x/d2), y: (v1.y/d1 + v2.y/d2) };
      const bl = Math.sqrt(bisectorVec.x*bisectorVec.x + bisectorVec.y*bisectorVec.y);
      const center = { 
        x: p2.x + (bisectorVec.x/bl) * bisectorLen, 
        y: p2.y + (bisectorVec.y/bl) * bisectorLen 
      };

      const startAngle = Math.atan2(pt1.y - center.y, pt1.x - center.x) * (180/Math.PI);
      let endAngle = Math.atan2(pt2.y - center.y, pt2.x - center.x) * (180/Math.PI);
      
      // Normalize angles for shortest arc
      if (Math.abs(endAngle - startAngle) > 180) {
        if (endAngle > startAngle) endAngle -= 360;
        else endAngle += 360;
      }

      const arcPts = this.arcToPolyline(center, r, startAngle, endAngle, 0.001);
      newVertices.push(...arcPts);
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
