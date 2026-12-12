/** Real DOCX -> Markdown exports in four isolated folders. The only injection is
 * a real filesystem write after the last observed absence check for that target. */
export async function runAssistantOutputHostProbes(app, { outputDirectory, historicalFixture, screenshot, paint, key }) {
  const doc = app.workspace.containerEl.ownerDocument;
  const win = doc.defaultView;
  const fs = win.require("node:fs/promises");
  const path = win.require("node:path");
  const crypto = win.require("node:crypto");
  const { Buffer } = win.require("node:buffer");
  const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
  const check = (value, message) => { if (!value) throw new Error(message); };
  const until = async (read, label, budget = 30000) => {
    const deadline = Date.now() + budget;
    while (Date.now() < deadline) {
      const value = read();
      if (value) return value;
      await new Promise(resolve => win.setTimeout(resolve, 60));
    }
    throw new Error("Timed out waiting for " + label);
  };
  const click = async (control, button = "left") => {
    control.scrollIntoView({ block: "nearest", inline: "nearest" });
    await paint(doc);
    const rect = control.getBoundingClientRect();
    win.desktopProbePointer = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, button };
    await until(() => win.desktopProbePointer === null, "trusted pointer");
  };
  const checks = [];
  const cases = [];
  const outputParent = await fs.realpath(outputDirectory);
  const entries = await fs.readdir(outputParent);
  const documents = entries.filter(name => /\.docx$/iu.test(name));
  if (historicalFixture) check(entries.length === 0, "Upgrade path wrote to the output folder");
  else check(documents.length === 1, "The previous Word export must produce exactly one DOCX");
  const wordBytes = await fs.readFile(historicalFixture ?? path.join(outputParent, documents[0]));
  const wordHash = hash(wordBytes);
  if (historicalFixture) {
    check(wordHash === "dcd26f085a7a833a09ded3b95c33d3187cc8202aeb668dd2510ceb747212fd05",
      "The independent DOCX control fixture changed");
  }
  const fixtureName = "Grouped output witness.docx";
  check(!app.vault.getFileByPath(fixtureName), "Group fixture already exists");
  const source = await app.vault.createBinary(fixtureName, Uint8Array.from(wordBytes).buffer);
  const explorer = app.workspace.getLeavesOfType("file-explorer").find(leaf => leaf.view.containerEl.ownerDocument === doc);
  check(explorer, "Missing real file explorer");
  await app.workspace.revealLeaf(explorer);
  const menuItem = labels => [...doc.querySelectorAll(".menu-item")].find(item =>
    labels.includes(item.querySelector(".menu-item-title")?.textContent.trim()) && item.getBoundingClientRect().width > 0);
  const convertLabels = ["Convert to Markdown (MD)", "DocWen: Convert to Markdown (MD)"];
  const moreLabels = ["Choose an action…", "DocWen: Choose an action…"];
  const findNotice = (known, text) => [...doc.querySelectorAll(".notice")].find(notice =>
    !known.has(notice) && notice.textContent.includes(text));

  for (const name of ["grouped-control", "grouped-extra", "grouped-edited", "grouped-occupied"]) {
    const folder = path.join(outputParent, name);
    await fs.mkdir(folder);
    const marker = "Foreign data held by " + name + "\n";
    const originalLstat = fs.lstat;
    let target = "";
    let stage = "";
    let witness = "";
    let expected = "";
    let expectedInode;
    let absentChecks = 0;
    let injected = false;
    let injectError = "";
    const wrapped = async function (entry, ...options) {
      try {
        return await originalLstat.call(fs, entry, ...options);
      } catch (missing) {
        if (missing?.code !== "ENOENT" || typeof entry !== "string" || path.dirname(entry) !== folder
          || path.basename(entry).startsWith(".")) throw missing;
        if (!target) target = entry;
        if (entry !== target || ++absentChecks !== 3 || name === "grouped-control") throw missing;
        try {
          const staging = (await fs.readdir(folder, { withFileTypes: true })).filter(item =>
            item.isDirectory() && !item.isSymbolicLink() && item.name.startsWith(".docwen-output-"));
          check(staging.length === 1, "Expected one prepared staging directory after the host check");
          stage = path.join(folder, staging[0].name);
          if (name === "grouped-occupied") {
            await fs.mkdir(target);
            expectedInode = String((await originalLstat.call(fs, target, { bigint: true })).ino);
            witness = path.join(target, "external-witness.txt");
            await fs.writeFile(witness, marker, { flag: "wx" });
            expected = marker;
          } else if (name === "grouped-extra") {
            witness = path.join(stage, "external-witness.txt");
            await fs.writeFile(witness, marker, { flag: "wx" });
            expected = marker;
          } else {
            const [primary] = (await fs.readdir(stage)).filter(file => file.endsWith(".md"));
            check(primary, "Core's real prepared Markdown artifact is missing");
            witness = path.join(stage, primary);
            expectedInode = String((await originalLstat.call(fs, witness, { bigint: true })).ino);
            expected = await fs.readFile(witness, "utf8") + marker;
            await fs.appendFile(witness, marker);
          }
          injected = true;
        } catch (error) {
          injectError = String(error);
          throw error;
        }
        // This is the genuine absence returned by the earlier lstat call. The
        // writer acted after that observation; the normal native rename now runs.
        throw missing;
      }
    };
    fs.lstat = wrapped;
    try {
      const fileRow = await until(() => explorer.view.containerEl.querySelector(
        '.nav-file-title[data-path="' + fixtureName + '"]') ?? explorer.view.containerEl.querySelector(
        '[data-path="' + fixtureName + '"] .nav-file-title'), "DOCX in real file explorer");
      const discovery = () => {
        const service = app.plugins.plugins["docwen-assistant"]?.capabilities;
        // No paths, cached content, error text or operation arguments in the evidence.
        return {
          pending: service?.preloadRequests?.size,
          running: Boolean(service?.running),
          previewWaiters: service?.running?.waiters,
          navigation: service?.running?.navigation,
        };
      };
      const beforeMenu = discovery();
      await click(fileRow, "right");
      if (!menuItem([...convertLabels, ...moreLabels])) {
        await click(await until(() => menuItem(["DocWen"]), "DocWen submenu"), "hover");
      }
      await click(await until(() => menuItem(convertLabels) || menuItem(moreLabels), "Markdown action"));
      win.desktopFolderError = null;
      win.desktopProbeInput = "assistant-output:" + name;
      let choseExport = false;
      let choseOptimization = false;
      const summary = await until(() => {
        if (win.desktopFolderError) {
          throw new Error(win.desktopFolderError + " " + JSON.stringify({
            beforeMenu, atFailure: discovery(), choseExport, choseOptimization,
          }));
        }
        const options = [...doc.querySelectorAll(".suggestion-item")];
        const exportItem = options.find(item => convertLabels.some(label => item.textContent.includes(label)));
        if (exportItem && !choseExport) { choseExport = true; exportItem.click(); }
        const direct = options.find(item => item.textContent.trim() === "No optimization");
        if (direct && !choseOptimization) { choseOptimization = true; direct.click(); }
        return doc.querySelector(".docwen-export-summary");
      }, "confirmed Markdown output directory", 60000);
      const rows = [...summary.querySelectorAll("dd")].map(row => row.textContent.trim());
      check(rows.includes(fixtureName) && rows.includes(folder), "Markdown confirmation selected an unexpected source or destination");
      await screenshot(name + "-review", doc);
      const known = new Set(doc.querySelectorAll(".notice"));
      await click(summary.closest(".modal").querySelector("button.mod-cta"));
      const notice = await until(() => findNotice(known, name === "grouped-control" ? "Exported: " : "Export failed: "),
        name + " result", 90000);
      const noticeText = notice.textContent;
      check(hash(Buffer.from(await app.vault.readBinary(source))) === wordHash, "DOCX source bytes changed");
      check(!injectError && absentChecks >= 3, "The real publication path did not reach the last absence check: " + injectError);
      await screenshot(name + "-result", doc);
      const outputEntries = (await fs.readdir(folder)).sort();
      const row = { name, sourceSha256: wordHash, absentChecks, injected, outputEntries, notice: noticeText,
        target: path.basename(target), stage: stage ? path.basename(stage) : null };
      if (name === "grouped-control") {
        check(outputEntries.length === 1 && outputEntries[0] === path.basename(target), "Unexpected successful Markdown publication");
        const [primary] = (await fs.readdir(target)).filter(file => file.endsWith(".md"));
        const markdown = await fs.readFile(path.join(target, primary));
        const text = historicalFixture ? "A short document with readable text and a small table." : "317592";
        check(markdown.toString().includes(text), "Published Markdown lost the real DOCX witness");
        row.markdownSha256 = hash(markdown);
        const dismiss = [...notice.querySelectorAll("button")].find(button => button.textContent.trim() === "Dismiss notification");
        if (dismiss) await click(dismiss);
      } else {
        check(injected && await fs.readFile(witness, "utf8") === expected, "Controlled writer data was not preserved");
        if (expectedInode !== undefined) {
          const preserved = name === "grouped-occupied" ? target : witness;
          check(String((await originalLstat.call(fs, preserved, { bigint: true })).ino) === expectedInode,
            "The competing inode was replaced");
        }
        const occupied = name === "grouped-occupied";
        check(outputEntries.length === 1 && outputEntries[0] === path.basename(occupied ? target : stage),
          "Incomplete or competing result cleanup changed the wrong directory");
        const expectedWarning = !occupied;
        check(noticeText.includes("Temporary data cleanup did not finish") === expectedWarning,
          "The visible export failure reported the wrong cleanup outcome");
        check(!noticeText.includes(folder), "Notice disclosed the full output path");
        const details = [...notice.querySelectorAll("button")].find(button => button.textContent.trim() === "Technical details");
        check(details, "Expected failure details action");
        await click(details);
        const preview = await until(() => doc.querySelector(".docwen-error-details pre"), "redacted details preview");
        row.diagnostics = JSON.parse(preview.textContent);
        check(row.diagnostics.redacted === true && !preview.textContent.includes(folder)
          && !preview.textContent.includes(marker.trim()), "Failure diagnostics contain private data");
        if (occupied) check(row.diagnostics.code === "cli_commit_failed" && row.diagnostics.details.systemCode === "EEXIST",
          "Real native no-replace conflict was not verified");
        else check(row.diagnostics.code === "cli_integrity_error"
          && row.diagnostics.warnings.some(warning => warning.code === "output_cleanup_failed"),
          "Prepared result drift or preserved data was not reported");
        row.preservedSha256 = hash(await fs.readFile(witness));
        await screenshot(name + "-details", doc);
        await key("Escape", 27, doc);
        await until(() => !doc.querySelector(".docwen-error-details pre"), "dismissed failure details");
      }
      cases.push(row);
      checks.push("Assistant real grouped Markdown export: " + name);
      win.desktopAssistantOutputCases = cases;
    } finally {
      fs.lstat = originalLstat;
    }
  }
  return { checks, cases };
}
