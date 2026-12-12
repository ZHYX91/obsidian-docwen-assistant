/** Exercise the public language selector and registered jump command in Obsidian. */
export async function runChronoModalDirectionHostProbes(app, { screenshot, paint, closeSettings }) {
  const checks = [];
  const observations = [];
  const check = (value, message) => { if (!value) throw new Error(message); };
  const until = async (read, label) => {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      const value = read();
      if (value) return value;
      await new Promise(resolve => window.setTimeout(resolve, 100));
    }
    throw new Error("Timed out waiting for " + label);
  };
  const snapshot = async () => Promise.all(app.vault.getMarkdownFiles()
    .sort((left, right) => left.path.localeCompare(right.path))
    .map(async file => [file.path, await app.vault.read(file)]));
  const selectLocale = async locale => {
    app.setting.open();
    const tab = app.setting.openTabById("chrono-notes");
    tab.containerEl.querySelector('[role="tab"]')?.click();
    const language = await until(() => tab.containerEl.querySelector(
      '[data-chrono-settings-control="language"]',
    ), "Chrono language setting");
    check([...language.options].some(option => option.value === locale), "Missing Chrono locale " + locale);
    language.value = locale;
    language.dispatchEvent(new language.ownerDocument.defaultView.Event("change", { bubbles: true }));
    await until(() => app.plugins.plugins["chrono-notes"].settings.locale === locale
      && tab.containerEl.querySelector('[data-chrono-settings-control="language"]')?.value === locale,
    "persisted Chrono language " + locale);
    await closeSettings();
    await paint(document);
  };
  const before = await snapshot();
  const hostDirection = getComputedStyle(document.body).direction;
  try {
    for (const [locale, direction] of [["ar", "rtl"], ["en", "ltr"]]) {
      await selectLocale(locale);
      check(getComputedStyle(document.body).direction === hostDirection, "Plugin language changed the host direction");
      check(app.commands.executeCommandById("chrono-notes:jump-to-date"), "Chrono jump command unavailable");
      const input = await until(() => document.querySelector(".modal input.prompt-input"), "Chrono jump date input");
      const modal = input.closest(".modal");
      const title = modal.querySelector(".modal-title");
      const content = modal.querySelector(".modal-content");
      check(title && content, "Jump modal is missing its native title or content");
      const actual = {
        locale, hostDirection, language: modal.lang, declared: modal.dir, modal: getComputedStyle(modal).direction,
        title: getComputedStyle(title).direction, content: getComputedStyle(content).direction,
      };
      observations.push(actual);
      check(actual.language === locale && actual.declared === direction && actual.modal === direction
        && actual.title === direction && actual.content === direction,
      "Chrono modal direction does not follow its chosen language: " + JSON.stringify(actual));
      input.value = "2026-10-01";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      check(input.value === "2026-10-01", "Jump modal changed the entered ISO date");
      await screenshot("chrono-jump-direction-" + locale);
      const cancel = content.querySelector("button:not(.mod-cta)");
      check(cancel, "Chrono jump modal has no cancel action");
      cancel.click();
      await until(() => !modal.isConnected, "cancelled Chrono jump dialog");
      check(JSON.stringify(await snapshot()) === JSON.stringify(before), "Cancelling a date jump changed Vault notes");
      checks.push("Chrono: " + locale + " jump modal declares its language; root, native title and content use " + direction
        + " under an unchanged " + hostDirection + " host; ISO input and cancel preserve every note");
    }
  } finally {
    // The disposable host matrix continues with its documented English labels.
    const modal = document.querySelector(".modal input.prompt-input")?.closest(".modal");
    modal?.querySelector(".modal-content button:not(.mod-cta)")?.click();
    await selectLocale("en");
  }
  return { checks, observations };
}
