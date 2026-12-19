# Alpha 7 rendering

Status key: **completed** = implemented, tested, usable today.
**experimental** = implemented and tested, approximation limits apply.
**partial** = some routes covered, others not. **deferred** = not built,
reason stated. Nothing below is claimed beyond what the tests check.

## What already existed (reused, not rebuilt)

- `render04` native CPU ray worker (Rust, BVH): anisotropic GGX, Schlick /
  exact dielectric Fresnel, metallic-roughness + ORM/normal maps, clearcoat,
  transmission/refraction with absorption, rectangular area lights with
  Monte-Carlo soft shadows, one diffuse GI bounce, aperture depth of field,
  progressive batches with previews, per-pixel adaptive stopping, guided
  (material/normal/depth) denoise, Radiance HDR decode (`lighting04`),
  equirect environment, studio light rigs, per-stage timing telemetry.
- `viewport` CPU rasterizer + WebGL2 (Three.js `MeshStandardMaterial`):
  PCF shadow maps, linear fog, adaptive resolution.
- `viewport/p2-effects`: opt-in study film with PCF shadow map, planar water
  reflection, screen-space contact AO, exponential fog, jittered accumulation.

## Alpha 7 additions

| Item | Status | Where | Notes |
|---|---|---|---|
| PBR metallic/roughness/env | completed (ray) + completed (TS evaluator) | `render04/src/shade.rs`, `render07/pbr.ts` | TS evaluator mirrors the worker model; hemisphere energy integral tested ≤ 1.02 for metallic 0/1 × roughness 0.05–1. Env specular uses Lagarde roughness Fresnel, not a split-sum LUT (approximation). |
| HDRI lighting, equirect sampling | completed | `render07/env.ts`, worker | Was nearest-neighbour in the worker; now bilinear with seamless longitude wrap, box mip chain, trilinear roughness sampling, `envIntensity` option. Mip blur is uniform in UV space (poles over-blurred), not a true GGX prefilter — experimental quality for very rough metals. |
| AO | completed (3 routes) | worker `aoSamples`, `render07/post.ts` SSAO, `render07/vertex-ao.ts` | Worker: cosine hemisphere occlusion, 1–16 samples, HDRI-aware ambient integration (was 1 sample, hemisphere-fit only). SSAO: deterministic kernel, on-screen occluders only, halo limits documented. Vertex AO: baked, Halton, brute force with explicit work budget (decimate large meshes). |
| Soft / contact shadows (PCF) | completed | worker area lights, WebGL PCF, `render07/post.ts` `pcfShadow` | Ray route is true soft shadows from finite emitters (penumbra + contact hardening via visibility sampling). `pcfShadow` is a weighted PCF sampler for raster shadow maps; contact-shadow screen-space tracing is **deferred** (SSAO covers contact darkening approximately). |
| Reflections / refractions | completed (existing ray route) | worker | Mirror/rough reflection and transmission already traced real geometry; Alpha 7 only changed the environment fallback to roughness-blurred sampling. Raster route still has planar reflection only in the p2 study film (partial). |
| Fog / atmospheric | completed | worker `fog` option, `render07/post.ts` `applyFog` | Analytic exponential height fog in the ray worker (was absent there) and as post. Density is per scene bounding radius (worker normalizes scenes). Background treated as 8 radii away so HDRI skies haze instead of vanishing. Secondary rays are not fogged (approximation, invisible at sane densities). No volumetric scattering / god rays — deferred. |
| DOF post | experimental | `render07/post.ts` `dofPost` | CoC gather with neighbour-CoC gating. Reference route remains worker aperture sampling. Gather bleeding at silhouettes is reduced, not eliminated. |
| Progressive / adaptive sampling | completed | worker batches + adaptive, `ProgressiveAccumulator` | Accumulator gives exact mean/variance, worst-pixel relative error, per-pixel active mask for adaptive drivers. |
| Denoising (bilateral) | completed | `render07/post.ts` `bilateralDenoise`, worker guided filter | Joint bilateral with colour/depth/normal guides, Lorentzian range kernel. Not a learned denoiser; very low spp still needs the worker's guided filter or more samples. |
| Performance measurements | completed | `render07/bench.ts`, worker stats | See measured table below. |
| GPU backend | deferred (report below) | — | No fake implementation. |

Protocol: worker packet bumped **R4.2 → R4.3** (adds fog density/colour/
falloff, AO samples, environment intensity after the denoise flag).
`render04/index.ts` and `render04/src/main.rs` must stay in sync; old
binaries reject the new packet with the rebuild message, by design.

## Measured performance

`bun render07/bench.ts`, Linux x64 VM, 1.5 shared CPUs under contention from
parallel work — treat as relative, not absolute. Ray scene: still-life
fixture, 10,956 triangles. Median of 2 (ray) / 3 (post).

| Row | Wall ms | Notes |
|---|---|---|
| Ray 192×108, spp 4, bounces 3 | 2,786 | native 1,878; trace 1,785; denoise 73 |
| Ray + HDRI env | 2,677 | HDRI sampling is not a bottleneck |
| Ray + HDRI + fog + aoSamples 8 | 4,577 | AO samples are the cost (+~70%); default stays 1 because spp also averages AO |
| Ray spp 16, bounces 4 | 6,800 | 331,776 samples, 0.021 ms/sample |
| Ray denoise off | 2,669 | guided denoise ≈ 0–3% at this size |
| Bilateral r2, 512×288 | ~3,300–4,800 | JS, contended VM; use radius 1–2 or downsampled guide |
| SSAO 16, 512×288 | ~740–1,290 | |
| DOF maxRadius 8, 512×288 | ~400–590 | |
| Fog post, 512×288 | ~45 | |
| Vertex AO bake | 5,564 | 1,685 verts × 32 samples × 3,202 tris, brute force |
| Env mip build 1024×512 | 18 | ~1,200 rough samples/ms in TS |

Honest read: the ray worker is single-threaded. At 192×108 spp4 it needs
~2.8 s wall on this contended VM; a 960×540 studio render is minutes, not
seconds. Parallelising the worker across tiles/threads is the single
biggest render-performance lever and is **not** done here (deferred, below).

## GPU backend feasibility (report only, nothing built)

Current state: WebGL2 via Three.js 0.160 for the interactive viewport only,
gated by an integrated-adapter allowlist (`viewport/contracts.ts`
`checkAdapter`: one specific Radeon R5 PCI id; everything else, including
discrete GPUs and SwiftShader, falls back to CPU raster). Headless renders
are CPU-only by design. No WebGPU, wgpu, Vulkan or Metal code exists.

Options, in order of value per risk:

1. **WebGPU compute for post effects** (SSAO/DOF/bilateral/progressive
   accumulation) in the browser viewport. The Alpha 7 post functions are
   pure buffer transforms and port directly to compute shaders. Keeps the
   CPU ray worker as the quality reference; GPU only accelerates preview.
   Risks: adapter policy must be revisited (current allowlist rejects
   almost everything), Safari WebGPU coverage, readback cost for stills.
   Estimate: 1–2 weeks including fallback paths and pixel-diff tests
   against the CPU implementations in `render07`.
2. **Multithreaded CPU ray worker** (tile parallelism). No new platform
   surface, benefits headless/CI/server renders, deterministic output is
   preservable per-tile. On a 4–8 core laptop this is likely a 3–6× wall
   improvement for studio renders — more than any shader micro-opt.
   Estimate: days, mostly around the stop-controller and telemetry.
   Recommended before any GPU ray work.
3. **Native GPU ray tracing** (wgpu compute BVH traversal). A second full
   renderer to keep in pixel agreement with the CPU worker, plus driver
   variance, no-GPU CI, and the unsigned-installer support burden.
   Not justified while (2) is undone and renders are stills, not realtime.
   Deferred.
4. **Three.js WebGPURenderer** (r160 ships it as an example module, not
   core): would replace the viewport rasterizer but not the ray worker,
   and churns the adapter/fallback policy. Deferred until it is core and
   the allowlist policy is re-decided.

Blockers that are policy, not technology: the integrated-only adapter
allowlist, CPU-only headless guarantee, and zero-budget/no-paid-cloud rule.
Any GPU route needs an explicit decision on those first.

## Tests

- `render07/render07.test.ts` — 13 tests: env sampling/seam/mips, PBR
  energy integral, bilateral noise/edge, SSAO corner, DOF focus/energy,
  fog identity/height, PCF penumbra, progressive statistics, vertex AO
  occlusion/determinism, malformed-input rejection throughout.
- `render04` Rust unit tests — 11 tests including new env bilinear/wrap/
  rough-mip and analytic height-fog tests.
- `render04/index.test.ts` — protocol R4.3, fog/env-intensity/AO-sample
  integration renders, determinism, malformed option rejection.
