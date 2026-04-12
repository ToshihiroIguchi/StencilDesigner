import * as Comlink from 'comlink';
import DxfParser from 'dxf-parser';
import polygonClipping from 'polygon-clipping';
import * as makerjs from 'makerjs';
import type { DrawingDocument, Diagnostics, Entity, PolylineEntity, CircleEntity, PathEntity } from '../types/schema';

/**
 * GeometryWorker.ts: Professional GEOMETRY ENGINE.
 * Version: 2.1 (Chain-Aware & Path-Native)
 * Strictly follows GEMINI.md: NO CUSTOM GEOMETRY LOGIC.
 */
export class GeometryWorker {
  /**
   * DXF Parsing using dxf-parser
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
      version: 1, entities: {}, layers: { '0': { name: '0', visible: true, locked: false } }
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
   * Offset Entity using Maker.js model.outline()
   */
  public offset(ent: Entity, distance: number): PathEntity | null {
    const model = this.entityToMakerModel(ent);
    // Correct access: makerjs.model.outline
    const offsetModel = makerjs.model.outline(model, distance);
    if (!offsetModel) return null;
    return this.makerModelToPathEntity(offsetModel, `${ent.id}_off_${Date.now()}`, ent.layer);
  }

  /**
   * Fillet using Maker.js chain.fillet()
   * This is the correct way to fillet a polyline in Maker.js.
   */
  public applyFillet(ent: Entity, radius: number): PathEntity | null {
    if (ent.type !== 'polyline' && ent.type !== 'path') return null;
    const model = this.entityToMakerModel(ent);
    
    try {
      // 1. Find the chain first
      const chain = makerjs.model.findSingleChain(model);
      if (!chain) return null;

      // 2. Use makerjs.chain.fillet
      const filletModel = makerjs.chain.fillet(chain, radius);
      if (!filletModel) return null;

      return this.makerModelToPathEntity(filletModel, `${ent.id}_fillet_${Date.now()}`, ent.layer);
    } catch (e) {
      console.error('Fillet failed:', e);
      return null;
    }
  }

  /**
   * Area calculation using makerjs.measure.modelArea
   */
  public calculateTotalArea(entities: Entity[]): number {
    let total = 0;
    entities.forEach(ent => {
      const model = this.entityToMakerModel(ent);
      total += makerjs.measure.modelArea(model);
    });
    return total;
  }

  /**
   * Helper: Maker Model -> PathEntity
   */
  private makerModelToPathEntity(model: makerjs.IModel, id: string, layer: string): PathEntity | null {
    const chains = makerjs.model.findChains(model);
    if (!chains || chains.length === 0) return null;

    const chain = chains[0];
    const pathSegments: PathEntity['segments'] = [];

    chain.links.forEach(link => {
      const p = link.walkedPath.pathContext;
      const origin = link.walkedPath.offset;

      if (p.type === 'line') {
        const line = p as makerjs.IPathLine;
        pathSegments.push({
          type: 'line',
          start: { x: line.origin[0] + origin[0], y: line.origin[1] + origin[1] },
          end: { x: line.end[0] + origin[0], y: line.end[1] + origin[1] }
        });
      } else if (p.type === 'arc') {
        const arc = p as makerjs.IPathArc;
        pathSegments.push({
          type: 'arc',
          center: { x: arc.origin[0] + origin[0], y: arc.origin[1] + origin[1] },
          radius: arc.radius,
          startAngle: arc.startAngle,
          endAngle: arc.endAngle
        });
      }
    });

    return {
      id, type: 'path', layer, segments: pathSegments, closed: chain.endless
    };
  }

  /**
   * Entity -> Maker Model
   */
  private entityToMakerModel(ent: Entity): makerjs.IModel {
    const model: makerjs.IModel = { paths: {} };
    if (ent.type === 'line') {
      model.paths!['p1'] = new makerjs.paths.Line([ent.start.x, ent.start.y], [ent.end.x, ent.end.y]);
    } else if (ent.type === 'circle') {
      model.paths!['p1'] = new makerjs.paths.Circle([ent.center.x, ent.center.y], ent.radius);
    } else if (ent.type === 'arc') {
      model.paths!['p1'] = new makerjs.paths.Arc([ent.center.x, ent.center.y], ent.radius, ent.startAngle, ent.endAngle);
    } else if (ent.type === 'polyline') {
      for (let i = 0; i < ent.vertices.length; i++) {
        const p1 = ent.vertices[i];
        const p2 = ent.vertices[(i + 1) % ent.vertices.length];
        if (!ent.closed && i === ent.vertices.length - 1) break;
        model.paths![`seg${i}`] = new makerjs.paths.Line([p1.x, p1.y], [p2.x, p2.y]);
      }
    } else if (ent.type === 'path') {
      ent.segments.forEach((seg, i) => {
        if (seg.type === 'line') model.paths![`seg${i}`] = new makerjs.paths.Line([seg.start.x, seg.start.y], [seg.end.x, seg.end.y]);
        else if (seg.type === 'arc') model.paths![`seg${i}`] = new makerjs.paths.Arc([seg.center.x, seg.center.y], seg.radius, seg.startAngle, seg.endAngle);
      });
    }
    return model;
  }

  public subtract(subject: Entity, clipper: Entity): PathEntity[] {
    const toCoords = (ent: Entity): [number, number][] => {
      const model = this.entityToMakerModel(ent);
      const chains = makerjs.model.findChains(model);
      if (!chains || chains.length === 0) return [];
      // Use reasonable tolerance for boolean visualization
      return makerjs.chain.toPoints(chains[0], 0.1).map(p => [p[0], p[1]] as [number, number]);
    };
    try {
      const result = polygonClipping.difference([toCoords(subject)], [toCoords(clipper)]);
      return result.flat().map((poly, idx) => ({
        id: `${subject.id}_sub_${idx}_${Date.now()}`,
        type: 'path', layer: subject.layer,
        segments: poly.map((p, i) => {
           const next = poly[(i + 1) % poly.length];
           return { type: 'line', start: { x: p[0], y: p[1] }, end: { x: next[0], y: next[1] } };
        }),
        closed: true
      }));
    } catch (e) {
      console.error('Boolean error:', e);
      return [];
    }
  }

  public generateArray(entities: Entity[], countX: number, countY: number, pitchX: number, pitchY: number): Entity[] {
    const result: Entity[] = [];
    entities.forEach(ent => {
      for (let ix = 0; ix < countX; ix++) {
        for (let iy = 0; iy < countY; iy++) {
          if (ix === 0 && iy === 0) continue;
          const offset = { x: ix * pitchX, y: iy * pitchY };
          const newId = `${ent.id}_arr_${ix}_${iy}_${Date.now()}`;
          if (ent.type === 'line') result.push({ ...ent, id: newId, start: { x: ent.start.x + offset.x, y: ent.start.y + offset.y }, end: { x: ent.end.x + offset.x, y: ent.end.y + offset.y } });
          else if (ent.type === 'circle') result.push({ ...ent, id: newId, center: { x: ent.center.x + offset.x, y: ent.center.y + offset.y } });
          else if (ent.type === 'arc') result.push({ ...ent, id: newId, center: { x: ent.center.x + offset.x, y: ent.center.y + offset.y } });
          else if (ent.type === 'polyline') result.push({ ...ent, id: newId, vertices: ent.vertices.map(v => ({ x: v.x + offset.x, y: v.y + offset.y })) });
          else if (ent.type === 'path') result.push({ ...ent, id: newId, segments: ent.segments.map(s => {
             if (s.type === 'line') return { ...s, start: { x: s.start.x + offset.x, y: s.start.y + offset.y }, end: { x: s.end.x + offset.x, y: s.end.y + offset.y } };
             return { ...s, center: { x: s.center.x + offset.x, y: s.center.y + offset.y } };
          })});
        }
      }
    });
    return result;
  }
}

if (typeof addEventListener !== 'undefined') {
  Comlink.expose(GeometryWorker);
}
