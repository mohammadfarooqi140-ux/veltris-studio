/** Agent scene-control tools + integrated MCP server for Veltris Studio. See README.md and docs/mcp.md. */
export { runMcpServer, createIntegratedMcpServer, MCP_TOOL_COUNT } from './server';
export { createSceneMcpTools, MCP_DEDUPED_SCENE_TOOLS } from './scene-adapter';
export { createGeometryTools, parseGlbMeshes } from './geometry-tools';
export { SceneTools, validateGlb, type ToolDef, type ToolCategory, type ChangeSummary } from './scene-tools';
export {
  boxMesh, extrudePolygon, revolveProfile, validateMeshData, applyTransform,
  hexToLinearRgba, linearToHex, type V3, type MeshData, type Bounds,
} from './geometry';
