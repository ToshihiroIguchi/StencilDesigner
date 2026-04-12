/**
 * StencilDesigner Internal Document Schema
 */

export type EntityType = 'line' | 'circle' | 'arc' | 'polyline' | 'path' | 'text';

export interface Point {
  x: number;
  y: number;
}

export interface BaseEntity {
  id: string;
  type: EntityType;
  layer: string;
  isProtected?: boolean;
}

export interface LineEntity extends BaseEntity {
  type: 'line';
  start: Point;
  end: Point;
}

export interface CircleEntity extends BaseEntity {
  type: 'circle';
  center: Point;
  radius: number;
}

export interface ArcEntity extends BaseEntity {
  type: 'arc';
  center: Point;
  radius: number;
  startAngle: number;
  endAngle: number;
}

export interface PolylineEntity extends BaseEntity {
  type: 'polyline';
  vertices: Point[];
  closed: boolean;
}

/**
 * PathEntity: High-precision composite shape
 * Allows mixing lines and arcs without discretization into points.
 */
export interface PathEntity extends BaseEntity {
  type: 'path';
  segments: (
    | { type: 'line'; start: Point; end: Point }
    | { type: 'arc'; center: Point; radius: number; startAngle: number; endAngle: number }
  )[];
  closed: boolean;
}

export interface TextEntity extends BaseEntity {
  type: 'text';
  content: string;
  insertionPoint: Point;
  height: number;
  rotation?: number;
}

export type Entity = LineEntity | CircleEntity | ArcEntity | PolylineEntity | PathEntity | TextEntity;

export interface Layer {
  name: string;
  color?: string;
  visible: boolean;
  locked: boolean;
}

export interface DrawingDocument {
  version: number;
  entities: Record<string, Entity>;
  layers: Record<string, Layer>;
}

export interface Diagnostics {
  unsupportedEntityCount: number;
  openEdges: number;
  invalidGeometries: number;
  warnings: string[];
  errors: string[];
}

export const VERSION = 1;

console.log('StencilDesigner Types loaded with Path support');
