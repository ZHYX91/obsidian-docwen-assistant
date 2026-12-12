"""Keep the old public package's limitation scoped to its exact archive."""


def wiki_line(core):
    if (core["coreKind"] == "published-release" and core["core"] == "0.24.2"
            and core["coreArchiveSha256"] == "a3d054f62024296bbb076ccf370fae0d892c075ca123d687bdbbc8f83ea33211"):
        return "[[Wiki navigation target]]"
    return r"\![[Wiki navigation target]]"
