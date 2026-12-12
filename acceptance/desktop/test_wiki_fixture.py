import unittest

from wiki_fixture import wiki_line


class WikiFixtureTest(unittest.TestCase):
    def test_only_exact_legacy_package_uses_plain_navigation(self):
        package = {
            "coreKind": "published-release",
            "core": "0.24.2",
            "coreArchiveSha256": "a3d054f62024296bbb076ccf370fae0d892c075ca123d687bdbbc8f83ea33211",
        }
        self.assertEqual(wiki_line(package), "[[Wiki navigation target]]")
        # Source and packaged Core may advertise the same product version.
        for candidate in ({"coreKind": "source-checkout-not-release-bundle", "core": "0.24.2"},
                          {**package, "core": "1.0.0"}, {**package, "coreArchiveSha256": "0" * 64}):
            with self.subTest(core=candidate):
                self.assertEqual(wiki_line(candidate), r"\![[Wiki navigation target]]")
