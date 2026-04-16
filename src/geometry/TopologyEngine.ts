import { 
  Clipper, 
  Paths64, 
  Path64, 
  Point64, 
  FillRule, 
  JoinType, 
  EndType, 
  Rect64 
} from 'clipper2-js';
import { Entity, Point } from '../types/schema';
import { MANUFACTURING_RULES } from './constants';

export interface ManufacturingRules {
  SCALE: number;           // 1000 for 1μm = 1unit
  MIN_BRIDGE_WIDTH: number;  // um
  MIN_GAP: number;          // um
  MIN_ISLAND_AREA: number;   // um^2
}

export interface AnalysisResult {
  islands: Point[][];      // CRITICAL: Dropped material pieces
  weakBridges: Point[][];  // WARNING: Bridges thinner than MIN_BRIDGE_WIDTH
  narrowGaps: Point[][];   // CRITICAL: Gaps narrower than MIN_GAP
  status: 'clean' | 'has_errors';
}

/**
 * TopologyEngine: Physical Manufacturability Simulation
 * 
 * Logic follows "Manufacturing correctness defines geometric correctness."
 * Uses morphological operations (Erode/Dilate) via Integer Geometry.
 */
export class TopologyEngine {
  private scale = MANUFACTURING_RULES.SCALE;

  public analyze(entities: Entity[]): AnalysisResult {
    const closedLoops = this.preparePaths(entities);
    
    if (closedLoops.length === 0) {
      return { islands: [], weakBridges: [], narrowGaps: [], status: 'clean' };
    }

    // --- 1. MATERIAL GENERATION ---
    // MATERIAL = SHEET - UNION(CUTS)
    const unionCuts = Clipper.Union(closedLoops, undefined, FillRule.EvenOdd);
    const bounds = Clipper.getBoundsPaths(unionCuts);
    const margin = 20 * this.scale;
    
    const sheetFrame = new Paths64();
    const framePath = new Path64();
    framePath.push(new Point64(bounds.left - margin, bounds.top - margin));
    framePath.push(new Point64(bounds.right + margin, bounds.top - margin));
    framePath.push(new Point64(bounds.right + margin, bounds.bottom + margin));
    framePath.push(new Point64(bounds.left - margin, bounds.bottom + margin));
    sheetFrame.push(framePath);

    const materialArea = Clipper.Difference(sheetFrame, unionCuts, FillRule.EvenOdd);

    // --- 2. PHYSICALLY DISCONNECTED ISLANDS (Hard Fail) ---
    // Components touching sheet boundary = MAIN_BODY, Others = ISLANDS
    const { islands } = this.separateIslands(materialArea, bounds, margin);

    // --- 3. NARROW GAPS (Hard Fail) ---
    // Rule: MIN_GAP = 20μm. 
    // Mechanism: Dilate CUTS by MIN_GAP / 2. If they touch, it's an error.
    const gapDelta = (MANUFACTURING_RULES.MIN_GAP * this.scale) / 2;
    const dilatedCuts = Clipper.InflatePaths(unionCuts, gapDelta, JoinType.Round, EndType.Polygon);
    const stableCuts = Clipper.InflatePaths(dilatedCuts, -gapDelta, JoinType.Round, EndType.Polygon);
    // Regions where cuts effectively merged or expanded beyond design:
    const gapViolations = Clipper.Difference(stableCuts, unionCuts, FillRule.EvenOdd);

    // --- 4. WEAK BRIDGES (Soft Fail / Warning according to prompt, but prompt says islands/gaps are primary) ---
    // Rule: MIN_BRIDGE_WIDTH = 20μm.
    const bridgeDelta = -(MANUFACTURING_RULES.MIN_BRIDGE_WIDTH * this.scale) / 2;
    const erodedMaterial = Clipper.InflatePaths(materialArea, bridgeDelta, JoinType.Round, EndType.Polygon);
    const stableMaterial = Clipper.InflatePaths(erodedMaterial, -bridgeDelta, JoinType.Round, EndType.Polygon);
    // Differences representing thin stalks or almost-islands:
    const bridgeViolations = Clipper.Difference(materialArea, stableMaterial, FillRule.EvenOdd);

    // --- 5. FILTERING & MAPPING ---
    const minArea = MANUFACTURING_RULES.MIN_ISLAND_AREA * this.scale * this.scale;
    const filteredIslands = this.filterByArea(islands, minArea);
    const filteredGaps = this.filterByArea(gapViolations, minArea);
    const filteredBridges = this.filterByArea(bridgeViolations, minArea);

    const status = (filteredIslands.length > 0 || filteredGaps.length > 0) ? 'has_errors' : 'clean';

    return {
      islands: this.toPointArrays(filteredIslands),
      weakBridges: this.toPointArrays(filteredBridges),
      narrowGaps: this.toPointArrays(filteredGaps),
      status
    };
  }

  private preparePaths(entities: Entity[]): Paths64 {
    const paths = new Paths64();
    for (const ent of entities) {
      if (ent.type === 'circle') {
        paths.push(Clipper.ellipse(new Point64(ent.center.x * this.scale, ent.center.y * this.scale), ent.radius * this.scale, ent.radius * this.scale, 64));
      } else if ((ent.type === 'polyline' || ent.type === 'path') && ent.closed) {
        const path = new Path64();
        if (ent.type === 'polyline') {
          ent.vertices.forEach(v => path.push(new Point64(v.x * this.scale, v.y * this.scale)));
        } else {
          ent.segments.forEach(seg => {
            if (seg.type === 'line') path.push(new Point64(seg.end.x * this.scale, seg.end.y * this.scale));
            else {
               // Arc approximation
               const steps = 16;
               const start = seg.startAngle * Math.PI / 180;
               const end = seg.endAngle * Math.PI / 180;
               for (let i = 1; i <= steps; i++) {
                 const a = start + (end - start) * (i / steps);
                 path.push(new Point64((seg.center.x + Math.cos(a)*seg.radius)*this.scale, (seg.center.y + Math.sin(a)*seg.radius)*this.scale));
               }
            }
          });
        }
        paths.push(path);
      }
    }
    return paths;
  }

  private separateIslands(material: Paths64, bounds: Rect64, margin: number): { islands: Paths64 } {
    const islands = new Paths64();
    const frameLeft = bounds.left - margin;
    const frameTop = bounds.top - margin;

    for (const p of material) {
      let isRoot = false;
      for (const pt of p) {
        if (pt.x === frameLeft || pt.y === frameTop || pt.x === bounds.right + margin || pt.y === bounds.bottom + margin) {
          isRoot = true;
          break;
        }
      }
      if (!isRoot) islands.push(p);
    }
    return { islands };
  }

  private filterByArea(paths: Paths64, minArea: number): Paths64 {
    const result = new Paths64();
    for (const p of paths) {
      if (Math.abs(Clipper.area(p)) > minArea) result.push(p);
    }
    return result;
  }

  private toPointArrays(paths: Paths64): Point[][] {
    const result: Point[][] = [];
    for (const p of paths) {
      result.push(p.map(pt => ({ x: pt.x / this.scale, y: pt.y / this.scale })));
    }
    return result;
  }
}
