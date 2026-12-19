/**
 * Retargeting basics (Alpha.8): move a clip between skeletons with different
 * proportions / rest orientations.
 * Completed: name normalisation + alias auto-mapping (Mixamo-style prefixes,
 * Left/Right, upper/lower arm/leg synonyms), rest-relative rotation transfer
 * q_target = q_target_rest * (q_source_rest^-1 * q_source_pose), root
 * translation scaled by height ratio, unmapped-bone reporting.
 * Partial: assumes both skeletons share the same world basis (+Y up, -Z
 * forward) and roughly T/A-pose rests; large rest-pose differences transfer
 * approximately. No foot locking / contact cleanup.
 * Deferred: pose-space correction, IK cleanup pass, facial/hand retarget.
 */
import { type Vec3, type Quat, V3, check, finiteNum, quatMul, quatConj, quatNorm } from './math';
import { type Skeleton, type Clip08, type ClipTrack, validateClip } from './skeleton';

const ALIASES: Record<string, string> = {
  pelvis: 'hips', hip: 'hips', root: 'hips',
  abdomen: 'spine', lowerback: 'spine',
  upperchest: 'chest', torso: 'chest',
  leftupperarm: 'leftarm', rightupperarm: 'rightarm',
  leftforearm: 'leftelbow', rightforearm: 'rightelbow',
  leftlowerarm: 'leftelbow', rightlowerarm: 'rightelbow',
  leftupperleg: 'leftthigh', rightupperleg: 'rightthigh',
  leftlowerleg: 'leftshin', rightlowerleg: 'rightshin',
  leftcalf: 'leftshin', rightcalf: 'rightshin',
  leftfoot: 'leftfoot', rightfoot: 'rightfoot',
  lefttoe: 'lefttoe', righttoe: 'righttoe',
  lefttoebase: 'lefttoe', righttoebase: 'righttoe',
  leftshoulder: 'leftclavicle', rightshoulder: 'rightclavicle',
  lhand: 'lefthand', rhand: 'righthand',
  larm: 'leftarm', rarm: 'rightarm',
  lleg: 'leftthigh', rleg: 'rightthigh',
};
/** Normalise a bone name for matching: strip namespaces/prefixes, fold case,
 *  separators and common synonyms. `mixamorig:LeftArm` -> `leftarm`. */
export function normalizeBoneName(name: string): string {
  check(typeof name === 'string' && name.length > 0, 'bone name must be non-empty');
  let n = name.split(':').pop()!.split('|').pop()!;
  n = n.replace(/^(mixamorig|armature|rig|bone)[_\-. ]?/i, '');
  n = n.toLowerCase().replace(/[^a-z0-9]/g, '');
  // Trailing index digits (spine1/spine2) keep the base joint only when the
  // base is a known alias target; otherwise keep them to avoid collisions.
  return Object.hasOwn(ALIASES, n) ? ALIASES[n]! : n; // 'constructor' must stay a bone name
}
export interface BoneMapping {
  map: Map<string, string>;          // source name -> target name
  unmappedSource: string[]; unmappedTarget: string[];
}
export function autoMapBones(source: Skeleton, target: Skeleton): BoneMapping {
  const targetByNorm = new Map<string, string>();
  for (const b of target.bones) {
    const n = normalizeBoneName(b.name);
    if (!targetByNorm.has(n)) targetByNorm.set(n, b.name); // first wins, deterministic
  }
  const map = new Map<string, string>(); const used = new Set<string>();
  const unmappedSource: string[] = [];
  for (const b of source.bones) {
    const t = targetByNorm.get(normalizeBoneName(b.name));
    if (t && !used.has(t)) { map.set(b.name, t); used.add(t); }
    else unmappedSource.push(b.name);
  }
  return {
    map, unmappedSource,
    unmappedTarget: target.bones.map(b => b.name).filter(n => !used.has(n)),
  };
}
export interface RetargetOptions {
  mapping?: Map<string, string>;
  /** Root translation scale. 'auto' = target height / source height. */
  rootScale?: number | 'auto';
  /** Also transfer non-root translations (scaled). Default false: target
   *  proportions are preserved, which is usually what you want. */
  copyTranslations?: boolean;
}
export interface RetargetResult {
  clip: Clip08; mapped: number;
  unmappedSource: string[]; unmappedTarget: string[]; rootScale: number;
}
export function retargetClip08(
  source: Skeleton, target: Skeleton, clip: Clip08, opts: RetargetOptions = {},
): RetargetResult {
  validateClip(source, clip);
  const auto = opts.mapping ? null : autoMapBones(source, target);
  const map = opts.mapping ?? auto!.map;
  check(map.size > 0, 'retarget mapping is empty — no bones matched');
  const usedTargets = new Set<string>();
  for (const [s, t] of map) {
    check(source.index.has(s), `mapping source bone ${s} not in source skeleton`);
    check(target.index.has(t), `mapping target bone ${t} not in target skeleton`);
    check(!usedTargets.has(t), `mapping target bone ${t} used twice`);
    usedTargets.add(t);
  }
  let rootScale: number;
  if (opts.rootScale === undefined || opts.rootScale === 'auto') {
    check(source.height > 1e-6, 'source skeleton height is ~0; pass rootScale explicitly');
    rootScale = target.height / source.height;
  } else rootScale = finiteNum(opts.rootScale, 'rootScale', 1e-6, 1e6);
  const srcRoot = source.bones.find(b => b.parent === null)?.name;
  const tracks: ClipTrack[] = [];
  const unmappedSource = new Set(auto?.unmappedSource ?? []);
  for (const track of clip.tracks) {
    const targetName = map.get(track.bone);
    if (!targetName) { unmappedSource.add(track.bone); continue; }
    const sBone = source.bones[source.index.get(track.bone)!];
    const tBone = target.bones[target.index.get(targetName)!];
    if (track.channel === 'rotation') {
      const sRestInv = quatConj(quatNorm(sBone.rotation!));
      tracks.push({
        bone: targetName, channel: 'rotation', times: [...track.times],
        values: track.values.map(v =>
          quatNorm(quatMul(tBone.rotation!, quatMul(sRestInv, quatNorm(v as Quat))))),
      });
    } else if (track.channel === 'translation') {
      const isRoot = track.bone === srcRoot;
      if (!isRoot && !opts.copyTranslations) continue; // keep target proportions
      tracks.push({
        bone: targetName, channel: 'translation', times: [...track.times],
        values: track.values.map(v => {
          const delta = V3.sub(v as Vec3, sBone.translation);
          return V3.add(tBone.translation, V3.scale(delta, rootScale));
        }),
      });
    } else { // scale: transfer relative to rest
      tracks.push({
        bone: targetName, channel: 'scale', times: [...track.times],
        values: track.values.map(v => (v as Vec3).map((x, i) =>
          tBone.scale![i] * (x / sBone.scale![i])) as Vec3),
      });
    }
  }
  const out: Clip08 = { name: clip.name, duration: clip.duration, loop: clip.loop, tracks };
  validateClip(target, out);
  return {
    clip: out, mapped: map.size,
    unmappedSource: [...unmappedSource].sort(),
    unmappedTarget: target.bones.map(b => b.name).filter(n => !usedTargets.has(n)),
    rootScale,
  };
}
