# Embedded Machine client

The Assistant 4.0.0 review build uses the MIT-licensed development archive
`zhyx91-docwen-machine-client-0.1.0.tgz` from DocWen commit
`6fb352833a7db4d01572d4ca9cf296efc7921f61`.
Its SHA-256 is `aada6953adf4dbba4a632f86f6b70ff19d0163456d9faa8a5f097323ee008a37`.
The lockfile pins the archive by relative path and SHA-512. A standalone checkout
can bundle the client without fetching a sibling repository. The desktop source
lane and ARM64 diagnostic use Core `694475193b1cb49163ddbff97ffcc30c87529b1d`
as their reference. Both revisions contain identical client and contract trees.

Before release, replace this development archive with the verified release candidate.
Update the package path, integrity, recorded digest and contract snapshot together.
Run a clean install and repeat the consumer checks and host acceptance with the final bytes.
An existing installation can retain an earlier build when a development archive keeps
the same name and version.
