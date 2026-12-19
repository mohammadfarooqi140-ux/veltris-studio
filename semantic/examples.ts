/**
 * Worked examples (Alpha.5): an architectural window unit in a wall panel
 * and a mechanical bolted flange. Both are built from named objects with
 * per-face materials so every semantic feature has something real to bite
 * on: selection by name/material/normal/area, thickness of the wall and
 * flange plate, clearance between glass and frame / bolt and hole, hole
 * reconstruction on a damaged copy, and projection UVs.
 */
import { fail, type SemanticMesh, type SemanticObject, type Vec3 } from './mesh';
import { triangulateWithHoles2D } from './holes';

class MeshBuilder {
  positions: number[] = [];
  indices: number[] = [];
  faceMaterials: (string | null)[] = [];
  constructor(readonly name: string) {}
  vertex(p: Vec3): number {
    this.positions.push(p[0], p[1], p[2]);
    return this.positions.length / 3 - 1;
  }
  tri(a: number, b: number, c: number, material: string | null) {
    this.indices.push(a, b, c);
    this.faceMaterials.push(material);
  }
  quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, material: string | null) {
    const ia = this.vertex(a), ib = this.vertex(b), ic = this.vertex(c), id = this.vertex(d);
    this.tri(ia, ib, ic, material);
    this.tri(ia, ic, id, material);
  }
  /** Axis-aligned box; each face gets its own vertices (hard edges). */
  box(center: Vec3, size: Vec3, material: string | null) {
    const [cx, cy, cz] = center, [hx, hy, hz] = [size[0] / 2, size[1] / 2, size[2] / 2];
    const x0 = cx - hx, x1 = cx + hx, y0 = cy - hy, y1 = cy + hy, z0 = cz - hz, z1 = cz + hz;
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], material); // +z
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], material); // -z
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], material); // +x
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], material); // -x
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], material); // +y
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], material); // -y
  }
  build(): SemanticMesh {
    return { name: this.name, positions: this.positions, indices: this.indices, faceMaterials: this.faceMaterials };
  }
}

export interface WindowExample {
  objects: SemanticObject[];
  dimensions: Record<string, number>;
}

/**
 * Wall panel 3.0 x 2.4 m, 0.2 m thick, with a centred 1.2 x 1.2 m opening;
 * timber frame, centre mullion, sill, and a 6 mm glass pane set 40 mm
 * behind the outer face. Objects: wall, frame, mullion, sill, glass.
 */
export function architecturalWindow(): WindowExample {
  const wallW = 3.0, wallH = 2.4, wallT = 0.2;
  const openW = 1.2, openH = 1.2, sillY = 0.9; // opening bottom height
  const openX0 = (wallW - openW) / 2, openX1 = openX0 + openW;
  const openY0 = sillY, openY1 = sillY + openH;
  const wall = new MeshBuilder('wall');
  // Four boxes around the opening (left, right, below, above).
  wall.box([openX0 / 2, wallH / 2, 0], [openX0, wallH, wallT], 'brick');
  wall.box([(openX1 + wallW) / 2, wallH / 2, 0], [wallW - openX1, wallH, wallT], 'brick');
  wall.box([wallW / 2, openY0 / 2, 0], [openW, openY0, wallT], 'brick');
  wall.box([wallW / 2, (openY1 + wallH) / 2, 0], [openW, wallH - openY1, wallT], 'brick');

  const frameT = 0.06, frameD = 0.14; // frame member width / depth
  const frame = new MeshBuilder('frame');
  frame.box([openX0 + frameT / 2, (openY0 + openY1) / 2, 0], [frameT, openH, frameD], 'timber');
  frame.box([openX1 - frameT / 2, (openY0 + openY1) / 2, 0], [frameT, openH, frameD], 'timber');
  frame.box([wallW / 2, openY1 - frameT / 2, 0], [openW - 2 * frameT, frameT, frameD], 'timber');
  frame.box([wallW / 2, openY0 + frameT / 2, 0], [openW - 2 * frameT, frameT, frameD], 'timber');

  const mullion = new MeshBuilder('mullion');
  mullion.box([wallW / 2, (openY0 + openY1) / 2, 0], [0.04, openH - 2 * frameT, 0.1], 'timber');

  const sill = new MeshBuilder('sill');
  sill.box([wallW / 2, openY0 - 0.025, 0.03], [openW + 0.16, 0.05, wallT + 0.06], 'stone');

  const glassT = 0.006;
  const glass = new MeshBuilder('glass');
  glass.box([wallW / 2, (openY0 + openY1) / 2, -0.04],
    [openW - 2 * frameT - 0.01, openH - 2 * frameT - 0.01, glassT], 'glass');

  return {
    objects: [
      { id: 'wall', name: 'wall', mesh: wall.build() },
      { id: 'frame', name: 'frame', mesh: frame.build() },
      { id: 'mullion', name: 'mullion', mesh: mullion.build() },
      { id: 'sill', name: 'sill', mesh: sill.build() },
      { id: 'glass', name: 'glass', mesh: glass.build() },
    ],
    dimensions: {
      wallWidth: wallW, wallHeight: wallH, wallThickness: wallT,
      openingWidth: openW, openingHeight: openH, sillHeight: sillY,
      frameMember: frameT, glassThickness: glassT,
      glassToFrameGap: 0.005,
    },
  };
}

export interface FlangeExample {
  objects: SemanticObject[];
  dimensions: Record<string, number>;
}

function circlePoints(radius: number, segments: number, center: [number, number] = [0, 0]): [number, number][] {
  return Array.from({ length: segments }, (_, i) => {
    const a = (i / segments) * Math.PI * 2;
    return [center[0] + radius * Math.cos(a), center[1] + radius * Math.sin(a)] as [number, number];
  });
}

/**
 * Bolted pipe flange: 200 mm OD plate, 24 mm thick, 80 mm bore, raised hub,
 * 8x 18 mm bolt holes on a 160 mm PCD, plus one 16 mm bolt shaft in a hole
 * (1 mm radial clearance; head held 2 mm off the plate so the radial gap is the minimum) so clearance analysis has a real answer.
 * Caps are triangulated with true holes (bore + bolt circles), not faked.
 * Axis is +Y; plate sits on y=0.
 */
export function mechanicalFlange(boltCount = 8): FlangeExample {
  if (!Number.isInteger(boltCount) || boltCount < 3 || boltCount > 64)
    fail('invalid_arguments', 'boltCount must be an integer in [3,64]');
  const outerR = 0.1, boreR = 0.04, plateT = 0.024;
  const pcdR = 0.08, holeR = 0.009, boltR = 0.008;
  const hubR = 0.065, hubH = 0.02;
  const outerSegs = 96, boreSegs = 64, holeSegs = 24;

  const boltCenters: [number, number][] = Array.from({ length: boltCount }, (_, i) => {
    const a = (i / boltCount) * Math.PI * 2;
    return [pcdR * Math.cos(a), pcdR * Math.sin(a)];
  });
  const flange = new MeshBuilder('flange');
  const cap = (y: number, flip: boolean, material: string) => {
    const { points, triangles } = triangulateWithHoles2D(
      circlePoints(outerR, outerSegs),
      [circlePoints(boreR, boreSegs), ...boltCenters.map((c) => circlePoints(holeR, holeSegs, c))],
    );
    const ids = points.map(([x, z]) => flange.vertex([x, y, z]));
    for (const [a, b, c] of triangles) {
      // 2D (x,z) CCW seen from +Y is CW in xz maths; orient explicitly.
      if (flip) flange.tri(ids[a]!, ids[b]!, ids[c]!, material);
      else flange.tri(ids[a]!, ids[c]!, ids[b]!, material);
    }
  };
  cap(plateT, false, 'steel'); // top, normal +Y
  cap(0, true, 'steel');       // bottom, normal -Y
  const wall = (loop: [number, number][], inward: boolean, material: string) => {
    const n = loop.length;
    for (let i = 0; i < n; i++) {
      const [x0, z0] = loop[i]!, [x1, z1] = loop[(i + 1) % n]!;
      if (inward) flange.quad([x0, 0, z0], [x1, 0, z1], [x1, plateT, z1], [x0, plateT, z0], material);
      else flange.quad([x1, 0, z1], [x0, 0, z0], [x0, plateT, z0], [x1, plateT, z1], material);
    }
  };
  wall(circlePoints(outerR, outerSegs), false, 'steel');
  wall(circlePoints(boreR, boreSegs), true, 'steel');
  for (const c of boltCenters) wall(circlePoints(holeR, holeSegs, c), true, 'steel');

  // Raised hub: annular ring on top of the plate.
  const hub = new MeshBuilder('hub');
  const hubCap = (() => {
    const { points, triangles } = triangulateWithHoles2D(
      circlePoints(hubR, boreSegs), [circlePoints(boreR, boreSegs)]);
    const ids = points.map(([x, z]) => hub.vertex([x, plateT + hubH, z]));
    for (const [a, b, c] of triangles) hub.tri(ids[a]!, ids[c]!, ids[b]!, 'steel');
  })();
  void hubCap;
  const hubWall = (loop: [number, number][], inward: boolean) => {
    const n = loop.length;
    for (let i = 0; i < n; i++) {
      const [x0, z0] = loop[i]!, [x1, z1] = loop[(i + 1) % n]!;
      if (inward) hub.quad([x0, plateT, z0], [x1, plateT, z1], [x1, plateT + hubH, z1], [x0, plateT + hubH, z0], 'steel');
      else hub.quad([x1, plateT, z1], [x0, plateT, z0], [x0, plateT + hubH, z0], [x1, plateT + hubH, z1], 'steel');
    }
  };
  hubWall(circlePoints(hubR, boreSegs), false);
  hubWall(circlePoints(boreR, boreSegs), true);
  // Hub underside annulus (sits on plate top; included so hub is closed).
  {
    const { points, triangles } = triangulateWithHoles2D(
      circlePoints(hubR, boreSegs), [circlePoints(boreR, boreSegs)]);
    const ids = points.map(([x, z]) => hub.vertex([x, plateT, z]));
    for (const [a, b, c] of triangles) hub.tri(ids[a]!, ids[b]!, ids[c]!, 'steel');
  }

  // One bolt shaft through the first hole, head above the plate.
  const bolt = new MeshBuilder('bolt');
  const [bx, bz] = boltCenters[0]!;
  const shaftSegs = 32;
  const shaftLoop = circlePoints(boltR, shaftSegs, [bx, bz]);
  for (let i = 0; i < shaftSegs; i++) {
    const [x0, z0] = shaftLoop[i]!, [x1, z1] = shaftLoop[(i + 1) % shaftSegs]!;
    bolt.quad([x1, -0.01, z1], [x0, -0.01, z0], [x0, plateT + 0.002, z0], [x1, plateT + 0.002, z1], 'zinc');
  }
  const headR = 0.013, headH = 0.01;
  const headLoop = circlePoints(headR, 6, [bx, bz]);
  for (let i = 0; i < 6; i++) {
    const [x0, z0] = headLoop[i]!, [x1, z1] = headLoop[(i + 1) % 6]!;
    bolt.quad([x1, plateT + 0.002, z1], [x0, plateT + 0.002, z0], [x0, plateT + 0.002 + headH, z0], [x1, plateT + 0.002 + headH, z1], 'zinc');
  }
  {
    const topIds = headLoop.map(([x, z]) => bolt.vertex([x, plateT + 0.002 + headH, z]));
    const centre = bolt.vertex([bx, plateT + 0.002 + headH, bz]);
    for (let i = 0; i < 6; i++) bolt.tri(centre, topIds[(i + 1) % 6]!, topIds[i]!, 'zinc');
    const botIds = shaftLoop.map(([x, z]) => bolt.vertex([x, -0.01, z]));
    const botCentre = bolt.vertex([bx, -0.01, bz]);
    for (let i = 0; i < shaftSegs; i++) bolt.tri(botCentre, botIds[i]!, botIds[(i + 1) % shaftSegs]!, 'zinc');
    // Underside of head: annulus from hex outline to shaft circle, so the
    // bolt is one closed shell (no internal disc, no open ring).
    const { points, triangles } = triangulateWithHoles2D(headLoop, [shaftLoop]);
    const ids = points.map(([x, z]) => bolt.vertex([x, plateT + 0.002, z]));
    for (const [a, b, c] of triangles) bolt.tri(ids[a]!, ids[b]!, ids[c]!, 'zinc');
  }

  return {
    objects: [
      { id: 'flange', name: 'flange', mesh: flange.build() },
      { id: 'hub', name: 'hub', mesh: hub.build() },
      { id: 'bolt', name: 'bolt', mesh: bolt.build() },
    ],
    dimensions: {
      outerDiameter: outerR * 2, boreDiameter: boreR * 2, plateThickness: plateT,
      pcdDiameter: pcdR * 2, holeDiameter: holeR * 2, boltDiameter: boltR * 2,
      boltRadialClearance: holeR - boltR, hubHeight: hubH, boltCount,
    },
  };
}
