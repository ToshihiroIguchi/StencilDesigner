import { Entity, Point, PolylineEntity } from '../types/schema';

/**
 * Chains multiple line/arc entities into a single polyline if their endpoints match.
 * Tolerance is in model units.
 */
export const chainEntities = (entities: Entity[], tolerance: number = 0.001): PolylineEntity[] => {
  if (entities.length < 2) return [];

  const remaining = [...entities].filter(e => e.type === 'line'); // Arcs/Circles support later
  const result: PolylineEntity[] = [];

  let idCounter = 1;

  while (remaining.length > 0) {
    const current = remaining.pop()!;
    if (current.type !== 'line') continue;

    let points: Point[] = [current.start, current.end];
    let changed = true;

    while (changed) {
      changed = false;
      for (let i = 0; i < remaining.length; i++) {
        const next = remaining[i] as any;
        if (next.type !== 'line') continue;

        const startPt = points[0];
        const endPt = points[points.length - 1];

        // Match with end of chain
        if (dist(endPt, next.start) < tolerance) {
          points.push(next.end);
          remaining.splice(i, 1);
          changed = true;
          break;
        } else if (dist(endPt, next.end) < tolerance) {
          points.push(next.start);
          remaining.splice(i, 1);
          changed = true;
          break;
        }
        // Match with start of chain
        else if (dist(startPt, next.start) < tolerance) {
          points.unshift(next.end);
          remaining.splice(i, 1);
          changed = true;
          break;
        } else if (dist(startPt, next.end) < tolerance) {
          points.unshift(next.start);
          remaining.splice(i, 1);
          changed = true;
          break;
        }
      }
    }

    if (points.length > 1) {
      // Check if closed
      const isClosed = dist(points[0], points[points.length - 1]) < tolerance;
      if (isClosed) {
        points.pop(); // Remove redundant last point
      }

      result.push({
        id: `chain_${Date.now()}_${idCounter++}`,
        type: 'polyline',
        layer: current.layer || '0',
        vertices: points,
        closed: isClosed
      });
    }
  }

  return result;
};

const dist = (p1: Point, p2: Point) => Math.sqrt(Math.pow(p1.x - p2.x, 2) + Math.pow(p1.y - p2.y, 2));
