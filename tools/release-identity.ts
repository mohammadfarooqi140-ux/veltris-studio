/* SPDX-License-Identifier: Apache-2.0 */
/*
 * Single source of truth for the current release identity.
 *
 * package.json carries the same version for the engine/MCP surfaces
 * (headless/queries.ts and headless/mcp/index.ts read it directly);
 * tools/release-identity.test.ts fails if the two ever drift. The
 * portable builder, finalizer and launcher import these constants so a
 * version bump is one edit here plus package.json, never a hunt through
 * literals. Alpha.5 is the integrated compact-default candidate; it is
 * not published until a release is cut and verified (see CHANGELOG.md).
 */
export const RELEASE_VERSION = "0.1.0-alpha.5";
export const ENGINE_RELEASE = "0.1.0-alpha.5";
