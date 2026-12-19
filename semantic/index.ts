/**
 * semantic/ — Alpha.5 semantic geometry.
 *
 * Selection by name/material/region/normal/area, spatial constraints with a
 * translation solver, alignment/distribution, grid/vertex/edge/face
 * snapping, wall-thickness and clearance analysis, improved hole
 * reconstruction (min-area DP + ear clipping, vs centroid fan), and
 * planar/box/cylindrical/spherical UV projection with seam reports.
 * Pure TypeScript, zero dependencies, Apache-2.0 (no GPL code).
 * See README.md in this folder and docs/semantic-geometry.md.
 */
export {
  SemanticError, TriangleBvh, validateMesh, validateObjects, faceInfos, boundsOf,
  computeVertexNormals, MAX_TRIANGLES, MAX_OBJECTS,
  type Vec3, type SemanticMesh, type SemanticObject, type ValidMesh, type ValidObject,
} from './mesh';
export {
  selectFaces, objectBounds, globToRegExp, inRegion, faceComponents,
  type SelectionQuery, type SelectionResult, type ObjectSelection, type Region,
} from './select';
export {
  alignObjects, distributeObjects, snapPoint, checkConstraints, solveConstraints,
  type Axis, type AlignOptions, type AlignResult, type SnapMode, type SnapOptions,
  type SnapResult, type SpatialConstraint, type ConstraintResult, type SolveOptions, type SolveResult,
} from './constraints';
export {
  wallThickness, clearanceBetween, clearanceMatrix,
  type ThicknessOptions, type ThicknessReport, type ClearanceOptions, type ClearanceReport,
} from './analysis';
export {
  boundaryLoops, fillHoles, minAreaTriangulation, earClip2D, triangulateWithHoles2D,
  type HoleInfo, type FillHolesOptions, type FillHolesResult,
} from './holes';
export {
  generateUvs, type UvProjection, type UvOptions, type UvResult,
} from './uv';
export {
  architecturalWindow, mechanicalFlange,
  type WindowExample, type FlangeExample,
} from './examples';
