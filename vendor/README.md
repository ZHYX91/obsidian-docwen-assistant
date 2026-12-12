# Embedded Machine client

The Assistant 4.0.0 review build uses the MIT-licensed development archive
`zhyx91-docwen-machine-client-0.1.0.tgz` from DocWen commit
`877c9dc5fd447f89a6cc4351bb09d3fcd0a5ba9f`.
Its SHA-256 is `fe9c54de39f33486f174a8250242c0eede54cdb87e4927d08e3d63cfd6892f0b`.
The lockfile pins the archive by relative path and SHA-512. A standalone checkout
can bundle the client without fetching a sibling repository. The desktop source
lane and ARM64 diagnostic use Core `65fbc99891314dde1ee20d93375ec38dc3688988`
as their reference.

Before release, replace this development archive with the verified release candidate.
Update the package path, integrity, recorded digest and contract snapshot together.
Run a clean install and repeat the consumer checks and host acceptance with the final bytes.
An existing installation can retain an earlier build when a development archive keeps
the same name and version.
