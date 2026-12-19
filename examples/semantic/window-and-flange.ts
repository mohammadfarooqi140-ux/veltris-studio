/**
 * Alpha.5 semantic-geometry worked examples.
 *   bun --no-env-file examples/semantic/window-and-flange.ts
 * Builds the architectural window and mechanical flange, then runs the
 * semantic queries an agent would ask about them and prints a JSON report.
 */
import {
  architecturalWindow, checkConstraints, clearanceBetween, fillHoles, generateUvs,
  mechanicalFlange, selectFaces, snapPoint, wallThickness,
} from '../../semantic/index';

const w = architecturalWindow();
const glass = w.objects.find((o) => o.id === 'glass')!;
const frame = w.objects.find((o) => o.id === 'frame')!;
const wall = w.objects.find((o) => o.id === 'wall')!;

const f = mechanicalFlange();
const flange = f.objects.find((o) => o.id === 'flange')!;
const bolt = f.objects.find((o) => o.id === 'bolt')!;
const damagedFlange = {
  name: 'flange-damaged', positions: flange.mesh.positions,
  indices: flange.mesh.indices.slice(90),
  faceMaterials: flange.mesh.faceMaterials!.slice(30),
};

const report = {
  window: {
    dimensions: w.dimensions,
    glassFaces: selectFaces(w.objects, { materials: ['glass'] }).totals,
    wallFrontFaces: selectFaces(w.objects, {
      namePattern: 'wall', normal: { direction: [0, 0, 1], maxAngleDeg: 1 },
    }).objects[0]!.selectedFaces,
    wallThicknessMin: wallThickness(wall.mesh).thickness.min,
    glassThicknessMin: wallThickness(glass.mesh).thickness.min,
    glassToFrameClearance: clearanceBetween(glass.mesh, frame.mesh).distance,
    constraints: checkConstraints(w.objects, [
      { type: 'minClearance', a: 'glass', b: 'frame', distance: 0.003 },
      { type: 'inside', object: 'glass', region: { min: [0.9, 0.9, -0.1], max: [2.1, 2.1, 0.1] } },
    ]),
    snapDemo: snapPoint([1.51, 1.49, 0.13], w.objects, { modes: ['grid', 'face'], gridSize: 0.1 }),
    wallBoxUv: generateUvs(wall.mesh, { projection: 'box' }).seamReport,
  },
  flange: {
    dimensions: f.dimensions,
    plateThicknessMedian: wallThickness(flange.mesh).areaWeighted.median,
    boltClearance: clearanceBetween(bolt.mesh, flange.mesh).distance,
    damagedFill: (() => {
      const filled = fillHoles(damagedFlange);
      return { filled: filled.filled, skipped: filled.skipped, watertightAfter: filled.watertightAfter };
    })(),
    cylindricalUv: generateUvs(flange.mesh, { projection: 'cylindrical' }).seamReport,
  },
};
console.log(JSON.stringify(report, null, 2));
