/**
 * Godot export conventions (Alpha.8): naming + manifest for glTF/GLB assets
 * headed to Godot 4.
 * Completed: collision suffix naming (reuses optimise/collisionName —
 * `-convcolonly` convex / `-colonly` trimesh were verified on Godot 4.8
 * headless in Alpha.4), humanoid bone-name mapping to Godot's
 * SkeletonProfileHumanoid names, axis/unit conventions, manifest builder
 * with duplicate-name detection, convex-shape .tscn snippet.
 * Experimental (verify in your Godot version before relying on them):
 * `-navmesh` / `-occ` suffixes and the `-loop` animation-name suffix —
 * these follow Godot's documented import hints but were NOT re-verified
 * headless in this milestone. No Godot editor was run for Alpha.8.
 * Deferred: writing a full .tscn scene, AnimationTree state machines,
 * root-motion extraction settings, import preset (.import) generation.
 */
import { type Vec3, check } from './math';
import { normalizeBoneName } from './retarget';
import { collisionName, type CollisionKind } from '../optimise/collision';

export { collisionName };
export type GodotNodeKind =
  | 'visual' | 'collision' | 'collision-only'
  | 'convex-collision' | 'convex-collision-only' | 'navmesh' | 'occluder';
const SUFFIX: Record<GodotNodeKind, string> = {
  visual: '',
  collision: '-col',
  'collision-only': '-colonly',
  'convex-collision': '-convcol',
  'convex-collision-only': '-convcolonly',
  navmesh: '-navmesh',       // experimental, see header
  occluder: '-occ',          // experimental, see header
};
export function godotNodeName(base: string, kind: GodotNodeKind = 'visual'): string {
  check(typeof base === 'string' && base.trim().length > 0, 'node base name required');
  check(Object.hasOwn(SUFFIX, kind), `unknown Godot node kind ${kind}`);
  const clean = base.trim().replace(/[^A-Za-z0-9_.-]+/g, '_');
  // Strip an existing import suffix so re-running never stacks them.
  const stripped = clean.replace(/-(convcolonly|convcol|colonly|col|navmesh|occ)$/, '');
  return stripped + SUFFIX[kind];
}
export function godotCollisionName(
  base: string, kind: CollisionKind, index = 0,
): string {
  return collisionName(base, kind, index, 'godot');
}
/** Animation name with Godot's loop import hint (experimental, see header). */
export function godotAnimationName(name: string, loop: boolean): string {
  check(typeof name === 'string' && name.trim().length > 0, 'animation name required');
  const clean = name.trim().replace(/[^A-Za-z0-9_.-]+/g, '_');
  const hasHint = /[-_]loop$/.test(clean);
  if (loop) return hasHint ? clean : `${clean}-loop`;
  return hasHint ? clean.replace(/[-_]loop$/, '') : clean;
}
export const isGodotLoopName = (name: string) => /[-_]loop$/.test(name);

/** Canonical (normalised) bone -> Godot SkeletonProfileHumanoid bone name. */
export const GODOT_HUMANOID_BONES: Record<string, string> = {
  hips: 'Hips', spine: 'Spine', chest: 'Chest', upperchest: 'UpperChest',
  neck: 'Neck', head: 'Head', jaw: 'Jaw',
  lefteye: 'LeftEye', righteye: 'RightEye',
  leftclavicle: 'LeftShoulder', rightclavicle: 'RightShoulder',
  leftarm: 'LeftUpperArm', rightarm: 'RightUpperArm',
  leftelbow: 'LeftLowerArm', rightelbow: 'RightLowerArm',
  lefthand: 'LeftHand', righthand: 'RightHand',
  leftthigh: 'LeftUpperLeg', rightthigh: 'RightUpperLeg',
  leftshin: 'LeftLowerLeg', rightshin: 'RightLowerLeg',
  leftfoot: 'LeftFoot', rightfoot: 'RightFoot',
  lefttoe: 'LeftToes', righttoe: 'RightToes',
};
export function godotBoneName(name: string): string | null {
  const key = normalizeBoneName(name);
  return Object.hasOwn(GODOT_HUMANOID_BONES, key) ? GODOT_HUMANOID_BONES[key]! : null;
}
/** Axis conversion. Veltris/glTF and Godot share +Y up, -Z forward, metres,
 *  so y-up assets need no conversion; z-up sources (e.g. Blender) rotate. */
export function toGodotPoint(p: Vec3, from: 'y-up' | 'z-up'): Vec3 {
  check(Array.isArray(p) && p.length === 3 && p.every(Number.isFinite), 'point must be finite Vec3');
  return from === 'y-up' ? [...p] as Vec3 : [p[0], p[2], -p[1]];
}
export interface GodotManifestInput {
  meshes: { name: string; kind?: GodotNodeKind }[];
  bones?: string[];
  animations?: { name: string; loop?: boolean }[];
}
export interface GodotManifest {
  conventions: { units: 'metres'; upAxis: '+Y'; forwardAxis: '-Z'; scale: 1 };
  nodes: { source: string; godot: string; kind: GodotNodeKind }[];
  bones: { source: string; godot: string | null }[];
  animations: { source: string; godot: string; loop: boolean }[];
  warnings: string[];
}
export function buildGodotManifest(input: GodotManifestInput): GodotManifest {
  check(input && Array.isArray(input.meshes), 'manifest needs a meshes array');
  const warnings: string[] = [];
  const nodes = input.meshes.map(m => ({
    source: m.name, kind: m.kind ?? 'visual' as GodotNodeKind,
    godot: godotNodeName(m.name, m.kind ?? 'visual'),
  }));
  const seen = new Map<string, string>();
  for (const n of nodes) {
    if (seen.has(n.godot))
      warnings.push(`duplicate Godot node name "${n.godot}" from "${seen.get(n.godot)}" and "${n.source}" — rename one before export`);
    else seen.set(n.godot, n.source);
    if (n.kind === 'navmesh' || n.kind === 'occluder')
      warnings.push(`"${n.godot}": ${n.kind} suffix is experimental — verify import in your Godot version`);
  }
  const bones = (input.bones ?? []).map(source => {
    const godot = godotBoneName(source);
    if (!godot) warnings.push(`bone "${source}" has no Godot humanoid mapping — it will import as a plain Skeleton3D bone`);
    return { source, godot };
  });
  const animations = (input.animations ?? []).map(a => ({
    source: a.name, loop: a.loop ?? false,
    godot: godotAnimationName(a.name, a.loop ?? false),
  }));
  if (animations.some(a => a.loop))
    warnings.push('looping animations use the "-loop" name hint (experimental) — confirm loop mode in the Godot import dock');
  return {
    conventions: { units: 'metres', upAxis: '+Y', forwardAxis: '-Z', scale: 1 },
    nodes, bones, animations, warnings,
  };
}
/** .tscn snippet: a StaticBody3D with one ConvexPolygonShape3D.
 *  Points are hull vertices in metres, Godot basis. */
export function godotConvexBodyTscn(name: string, points: Vec3[]): string {
  check(points.length >= 4, 'convex shape needs at least 4 points');
  points.forEach((p, i) => check(Array.isArray(p) && p.length === 3 &&
    p.every(Number.isFinite), `point ${i} must be finite Vec3`));
  const node = godotNodeName(name, 'visual');
  const packed = points.map(p => p.map(x => Number(x.toFixed(6))).join(', ')).join(', ');
  return [
    '[gd_scene format=3]', '',
    `[sub_resource type="ConvexPolygonShape3D" id="ConvexPolygonShape3D_1"]`,
    `points = PackedVector3Array(${packed})`, '',
    `[node name="${node}" type="StaticBody3D"]`, '',
    `[node name="CollisionShape3D" type="CollisionShape3D" parent="."]`,
    'shape = SubResource("ConvexPolygonShape3D_1")', '',
  ].join('\n');
}
