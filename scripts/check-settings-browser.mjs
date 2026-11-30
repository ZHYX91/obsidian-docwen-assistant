import { execFileSync } from "node:child_process";

for (const name of ["settings-dropdown", "sidebar-layout", "status-contrast"]) {
  const fixture = new URL(`../tests/browser/${name}.html`, import.meta.url);
  const html = execFileSync(process.env.CHROME_BIN ?? "google-chrome", [
    "--headless", "--disable-gpu", "--dump-dom", fixture.href,
  ], { encoding: "utf8", timeout: 30_000 });
  if (!/<html\b[^>]*\bdata-result="passed"/u.test(html)) {
    throw new Error(`${name} failed: ${/<pre id="report">([^<]*)/u.exec(html)?.[1] ?? "fixture did not run"}`);
  }
  console.log(`${name} passed in Chromium.`);
}
