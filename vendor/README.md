# Embedded Machine client

The Assistant 4.0.0 review build uses the MIT-licensed development archive
`zhyx91-docwen-machine-client-0.1.0.tgz` from DocWen commit
`43c6d74c37f3837b9b32985122092e58cc159b6b`.
Its SHA-256 is `eea96d84522d2106917a1ab92299b763c39812c0b91bbe538e2eac1565fd7897`.
The lockfile pins the archive by relative path and SHA-512. A standalone checkout
can bundle the client without fetching a sibling repository. The desktop source
lane and ARM64 diagnostic use Core `f7d56849aa2ba9e0c797675b7e5d81aba5ad5bce`
as their reference. The two revisions differ only in TypeScript client code and tests.

Before release, replace this development archive with the verified release candidate.
Update the package path, integrity, recorded digest and contract snapshot together.
Run a clean install and repeat the consumer checks and host acceptance with the final bytes.
An existing installation can retain an earlier build when a development archive keeps
the same name and version.
