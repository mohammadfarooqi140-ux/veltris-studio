# Roadmap

These are proposed priorities, not a shipping schedule. A feature is ready to describe as supported when someone else can reproduce the result from a clean checkout.

## Before publishing any release

1. Verify the rights to each new fixture, dependency and artwork. Preserve the [project license](LICENSE), required notices and attribution. Treat the project name and logo separately.
2. Rehearse setup with locked dependencies and an empty output directory. Save, reopen and export an edited asset. Record the platforms actually tested.
3. Review the exact archive and checksums. Verify that assets, paths and history are safe to share. Establish private security and conduct reporting routes.

## Improve the editing loop

- Make a failed edit explain which revision or object changed, with recovery steps that preserve the existing scene.
- Test more curved surfaces against independent sample points. Include difficult weights and manually edited meshes as refusal cases.
- Compare saved transforms, material assignments, animation channels and scale after export in additional readers. Record losses by format.

## Improve what the camera sees

- Review hand contact, load transfer, clothing and planted feet from more than one angle.
- Measure thin edges and motion stability together. A softer image can appear steadier while losing detail.
- Compare optical samples, denoising and raster approximations on the same lighting setup. Publish setup, pixel work, encoding, disk time and memory separately.

## Improve portability

Run isolated Windows, Linux and macOS build checks with documented compiler versions. Test recovery from interrupted work, changes at shot boundaries and audio-only edits. Keep the core workflow usable on modest laptops. Profile the same workload across mainstream desktops and workstations before recommending worker counts. Test scheduler limits, memory pressure and cache reuse on larger compute configurations before making scaling claims.

See [contributing](CONTRIBUTING.md) for the evidence to include with a proposed change.
