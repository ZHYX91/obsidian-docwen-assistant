# Embedded Machine client

The Assistant 4.0.0 review build uses the MIT-licensed development archive
`zhyx91-docwen-machine-client-0.1.0.tgz` from DocWen commit
`ef5f9f9fb7b163ba001d3e2758144ef02a781cbb`.
Its SHA-256 is `a648db769d33e02c8f666cb07efe63d157e2cd6a5d2ce4d38dd3078e86d8e0a5`.
The lockfile pins the archive by relative path and SHA-512. A standalone checkout
can bundle the client without fetching a sibling repository. The desktop source
lane and ARM64 diagnostic use Core `7082f0f49b0d555b9ab55e3f5df15abbd62569e6`
as their reference. The contract snapshot comes from this integration revision, which shares the archived TypeScript client tree.

Before release, replace this development archive with the verified release candidate.
Update the package path, integrity, recorded digest and contract snapshot together.
Run a clean install and repeat the consumer checks and host acceptance with the final bytes.
An existing installation can retain an earlier build when a development archive keeps
the same name and version.
