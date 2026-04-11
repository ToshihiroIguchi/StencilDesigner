import makerjs from 'makerjs';
import { DrawingDocument, Entity } from '../types/schema';

export const documentToMakerModel = (doc: DrawingDocument): makerjs.IModel => {
  const model: makerjs.IModel = {
    models: {}
  };

  Object.entries(doc.entities).forEach(([id, ent]) => {
    const layerName = ent.layer || '0';
    if (!model.models![layerName]) {
      model.models![layerName] = { paths: {}, layer: layerName };
    }

    const layerModel = model.models![layerName];

    if (ent.type === 'line') {
      layerModel.paths![id] = new makerjs.paths.Line(
        [ent.start.x, ent.start.y],
        [ent.end.x, ent.end.y]
      );
    } else if (ent.type === 'circle') {
      layerModel.paths![id] = new makerjs.paths.Circle(
        [ent.center.x, ent.center.y],
        ent.radius
      );
    } else if (ent.type === 'arc') {
      layerModel.paths![id] = new makerjs.paths.Arc(
        [ent.center.x, ent.center.y],
        ent.radius,
        ent.startAngle,
        ent.endAngle
      );
    } else if (ent.type === 'polyline') {
      // Maker.js Connectors / Polyline
      const vertices = ent.vertices.map(v => [v.x, v.y]);
      // For a closed polyline, we can use a model with lines
      const polyModel: makerjs.IModel = { paths: {} };
      for (let i = 0; i < vertices.length; i++) {
        const p1 = vertices[i];
        const p2 = vertices[(i + 1) % vertices.length];
        if (!ent.closed && i === vertices.length - 1) break;
        polyModel.paths![`seg_${i}`] = new makerjs.paths.Line(p1, p2);
      }
      if (!model.models![layerName].models) model.models![layerName].models = {};
      model.models![layerName].models![id] = polyModel;
    }
  });

  return model;
};

export const exportToDxf = (doc: DrawingDocument): string => {
  const model = documentToMakerModel(doc);
  return makerjs.exporter.toDXF(model);
};

export const exportToSvg = (doc: DrawingDocument): string => {
  const model = documentToMakerModel(doc);
  return makerjs.exporter.toSVG(model);
};
