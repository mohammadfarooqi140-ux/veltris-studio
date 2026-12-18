# Security policy

Veltris Studio is a local development tool, not a security boundary. It is
alpha software: there is no guaranteed support period or response time.

## Supported versions

Only the latest published release on the `0.1.0-alpha` line is supported
(currently the alpha.2 line; alpha.1 and earlier prereleases are not
supported). Fixes, if made, land in a new alpha release; older alphas are
not patched.

## Private reporting

Private vulnerability reporting is enabled on the GitHub repository. Report
vulnerabilities privately through **Security → Report a vulnerability** on
the repository. Do **not** put vulnerability details in public issues, pull
requests, discussions or examples.

Include the affected version or revision, platform, impact and a minimal
safe example using synthetic data. Redact credentials, personal
identifiers, private paths and sensitive logs. Do not test on systems you
do not own or administer. For nonsecurity conduct issues, see the
[code of conduct](CODE_OF_CONDUCT.md).

Maintainers should confirm receipt in private, limit access to reviewers,
agree on disclosure with the reporter and verify any correction against
sanitized regression data. A public advisory should explain affected
versions, impact, mitigations and upgrade steps without leaking private
information.

## Local operation

- Review scripts, plans, dependencies and imported content before use. A TypeScript script runs with your account's permissions. Neither a workspace path check nor an agent approval step is a sandbox.
- Work in an isolated directory as a nonprivileged user, back up originals and limit job sizes. Stop and inspect unexpected output paths, permission prompts or requests for secrets.
- Treat the command stream as trusted input. Keep optional local servers and workers private. Do not expose the authoring process to untrusted clients.
- Review exported projects, scene metadata, media and logs before sharing. Successful export is not a privacy scan.

See [setup](docs/setup.md) for prerequisites.
