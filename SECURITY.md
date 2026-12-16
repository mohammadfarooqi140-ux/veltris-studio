# Security policy

Veltris Studio v0.1.0-alpha.1 is a local development tool, not a security boundary. This alpha has no guaranteed support period or response time.

## Private reporting

Do **not** put vulnerability details in public issues, pull requests, discussions or examples. In a hosted repository, use **Security → Report a vulnerability** only if that private option is visible. Otherwise use a verified private contact listed by the maintainers. If neither is available, request a private route without revealing any details. This source copy does not establish or verify a reporting channel.

Include the affected version or revision, platform, impact and a minimal safe example using synthetic data. Redact credentials, personal identifiers, private paths and sensitive logs. Do not test on systems you do not own or administer. For nonsecurity conduct issues, see the [code of conduct](CODE_OF_CONDUCT.md).

Maintainers should confirm receipt in private, limit access to reviewers, agree on disclosure with the reporter and verify any correction against sanitized regression data. A public advisory should explain affected versions, impact, mitigations and upgrade steps without leaking private information.

## Local operation

- Review scripts, plans, dependencies and imported content before use. A TypeScript script runs with your account's permissions. Neither a workspace path check nor an agent approval step is a sandbox.
- Work in an isolated directory as a nonprivileged user, back up originals and limit job sizes. Stop and inspect unexpected output paths, permission prompts or requests for secrets.
- Treat the command stream as trusted input. Keep optional local servers and workers private. Do not expose the authoring process to untrusted clients.
- Review exported projects, scene metadata, media and logs before sharing. Successful export is not a privacy scan.

See [setup](docs/setup.md) for prerequisites. Before opening a hosted repository, maintainers must configure and test a confidential reporting route.
