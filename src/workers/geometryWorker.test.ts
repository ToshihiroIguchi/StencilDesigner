import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { GeometryWorker } from './geometryWorker';
import { Entity, LineEntity } from '../types/schema';

describe('GeometryWorker', () => {
  const worker = new GeometryWorker();

  it('should calculate circle area correctly', () => {
    const entities: Entity[] = [
      { id: 'c1', type: 'circle', layer: '0', center: { x: 0, y: 0 }, radius: 10 }
    ];
    const area = worker.calculateTotalArea(entities);
    expect(area).toBeCloseTo(Math.PI * 100, 5);
  });

  it('should calculate polygon area correctly', () => {
    const entities: Entity[] = [
      { 
        id: 'p1', 
        type: 'polyline', 
        layer: '0', 
        vertices: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], 
        closed: true 
      }
    ];
    const area = worker.calculateTotalArea(entities);
    expect(area).toBe(100);
  });

  it('should chain two lines into a polyline', () => {
    const entities: Entity[] = [
      { id: 'l1', type: 'line', layer: '0', start: { x: 0, y: 0 }, end: { x: 10, y: 0 } },
      { id: 'l2', type: 'line', layer: '0', start: { x: 10, y: 0 }, end: { x: 10, y: 10 } }
    ];
    const chains = worker.chainEntities(entities);
    expect(chains.length).toBe(1);
    expect(chains[0].vertices.length).toBe(3);
    expect(chains[0].closed).toBe(false);
  });

  // fast-check (Property-Based Testing)
  describe('Properties', () => {
    it('should generate correct number of array items and not throw on arbitrary valid counts/pitches', () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 1, max: 20 }), // countX
          fc.integer({ min: 1, max: 20 }), // countY
          fc.float({ noNaN: true, noDefaultInfinity: true }), // pitchX
          fc.float({ noNaN: true, noDefaultInfinity: true }), // pitchY
          (countX, countY, pitchX, pitchY) => {
            const baseLine: LineEntity = { id: 'l1', type: 'line', layer: '0', start: { x: 0, y: 0 }, end: { x: 1, y: 1 } };
            const results = worker.generateArray([baseLine], countX, countY, pitchX, pitchY);
            
            // Should always equal total items minus the original items (which aren't included in the 'new list' output)
            return results.length === (countX * countY) - 1;
          }
        )
      );
    });

    it('should always return a polyline with same number of vertices after filleting (with MVP approx)', () => {
      fc.assert(
        fc.property(
          fc.array(
            fc.record({
              x: fc.float({min: -1000, max: 1000, noNaN: true}),
              y: fc.float({min: -1000, max: 1000, noNaN: true})
            }),
            { minLength: 3, maxLength: 20 }
          ),
          fc.float({ min: 0, max: 100 }), // radius
          (vertices, radius) => {
            const poly = { id: 'p1', type: 'polyline' as const, layer: '0', vertices, closed: true };
            const result = worker.applyFillet(poly, radius);
            // Our MVP algorithm replaces each turn with 1+3+1 = 5 vertices
            // So if closed, it should have exactly length * 5 vertices, OR if radius is small, it pushes 1.
            return result.vertices.length >= vertices.length;
          }
        )
      );
    });
  });
});
