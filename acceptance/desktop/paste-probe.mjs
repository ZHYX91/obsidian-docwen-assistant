import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

export async function verifyVisiblePasteAndUndo(session) {
  const plain = "Public summary\n\tOK";
  const html = '<table><tr><td><details><summary>Public summary</summary>INTERNAL-DRAFT</details></td><td>OK</td></tr></table>';
  const initial = "Paste fixture\n";
  await session.evaluate(`(async () => {
    const file = await app.vault.create("Paste visibility.md", ${JSON.stringify(initial)});
    const leaf = app.workspace.getLeaf(true);
    await leaf.openFile(file, { active:true, state:{mode:"source"} });
    app.workspace.setActiveLeaf(leaf,{focus:true});
    window.focus();
    leaf.view.editor.focus();
    leaf.view.editor.setCursor({line:1,ch:0});
    await navigator.clipboard.write([new ClipboardItem({
      "text/html": new Blob([${JSON.stringify(html)}], {type:"text/html"}),
      "text/plain": new Blob([${JSON.stringify(plain)}], {type:"text/plain"})
    })]);
  })()`);
  async function pressAndRead(keys, expected) {
    const typed = spawnSync("xdotool", ["key","--clearmodifiers",keys], {encoding:"utf8",timeout:3000});
    assert.equal(typed.status, 0, typed.stderr);
    let observed;
    for (let i = 0; i < 50; i++) {
      observed = await session.evaluate("app.workspace.activeLeaf.view.editor.getValue()");
      if (observed === expected) return;
      await delay(100);
    }
    assert.equal(observed, expected, "Unexpected Markdown after " + keys);
  }
  await pressAndRead("ctrl+v", initial + plain);
  await pressAndRead("ctrl+z", initial);
  return { visible: plain, hiddenTextExcluded:true, undoRestored:true };
}
