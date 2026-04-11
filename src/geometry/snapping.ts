import { Point } from '../types/schema';
import paper from 'paper';

export interface SnapResult {
  point: Point;
  type: 'endpoint' | 'midpoint' | 'center' | 'intersection' | 'grid';
  targetId?: string;
}

export const findSnapPoint = (
  mousePoint: paper.Point,
  options: { 
    gridSnap?: boolean; 
    gridSize?: number; 
    objectSnap?: boolean; 
    tolerance?: number; 
  } = {}
): SnapResult | null => {
  const { gridSnap = false, gridSize = 1, objectSnap = true, tolerance = 10 } = options;

  if (objectSnap && paper.project) {
    const hitResult = paper.project.hitTest(mousePoint, {
      segments: true,
      stroke: true,
      tolerance: tolerance,
      match: (hit: paper.HitResult) => hit.item.data && hit.item.data.id
    });

    if (hitResult && hitResult.type === 'segment') {
      return {
        point: { x: hitResult.segment.point.x, y: hitResult.segment.point.y },
        type: 'endpoint',
        targetId: hitResult.item.data.id
      };
    }
  }

  if (gridSnap) {
    const gx = Math.round(mousePoint.x / gridSize) * gridSize;
    const gy = Math.round(mousePoint.y / gridSize) * gridSize;
    
    // Grid snap usually has lower priority than object snap but applies to the whole canvas
    return {
      point: { x: gx, y: gy },
      type: 'grid'
    };
  }

  return null;
};
