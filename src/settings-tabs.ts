import type { SettingsPageDefinition, SettingsPageId } from "./settings-definitions";
import { createScrollButton, observeTabOverflow, revealSettingsTab } from "./settings-tab-overflow";
import { getCurrentLocale, t } from "./i18n";
import { preserveSettingsView } from "./settings-view-state";

let settingsTabsInstance = 0;

export interface SettingsTabsOptions {
  readonly ariaLabel: string;
  readonly containerEl: HTMLElement;
  readonly initialPageId: SettingsPageId;
  readonly pages: readonly SettingsPageDefinition[];
  readonly renderPage: (containerEl: HTMLElement, page: SettingsPageDefinition) => void;
}

/** Accessible top-tab navigation independent from the settings-row renderer. */
export class SettingsTabs {
  private activeIndex = -1;
  private readonly buttons: HTMLButtonElement[] = [];
  private readonly instanceId = ++settingsTabsInstance;
  private readonly panelElementId = `docwen-settings-panel-${this.instanceId}`;
  private readonly overflowCleanup: () => void;
  private readonly panelEl: HTMLElement;
  private readonly tabListEl: HTMLElement;

  constructor(private readonly options: SettingsTabsOptions) {
    const initialIndex = options.pages.findIndex((page) => page.id === options.initialPageId);

    const rootEl = options.containerEl.createDiv({ cls: "docwen-settings-root" });
    // The plugin language may differ from Obsidian's in either direction.
    const locale = getCurrentLocale();
    rootEl.setAttribute("lang", locale);
    rootEl.setAttribute("dir", locale === "ar" ? "rtl" : "ltr");
    const bar = rootEl.createDiv({ cls: "docwen-settings-tab-bar" });
    const previous = createScrollButton(bar, "previous", t("settingsPreviousTabs"));
    this.tabListEl = bar.createDiv({
      cls: "docwen-settings-tabs",
      attr: {
        "aria-label": options.ariaLabel,
        "aria-orientation": "horizontal",
        role: "tablist",
      },
    });
    this.panelEl = rootEl.createDiv({
      cls: "docwen-settings-panel",
      attr: { id: this.panelElementId, role: "tabpanel", tabindex: "0" },
    });

    options.pages.forEach((page, index) => this.createTab(page, index));
    const next = createScrollButton(bar, "next", t("settingsNextTabs"));
    this.activate(initialIndex < 0 ? 0 : initialIndex, false);
    this.overflowCleanup = observeTabOverflow(bar, this.tabListEl, previous, next);
  }

  /** Close this strip and return the page to restore on the next display. */
  close(): SettingsPageId {
    this.overflowCleanup();
    return this.activePageId;
  }

  get activePageId(): SettingsPageId {
    return this.options.pages[this.activeIndex]?.id ?? "general";
  }

  renderActivePage(): void {
    const page = this.options.pages[this.activeIndex];
    if (!page) return;
    preserveSettingsView(this.panelEl, () => {
      this.panelEl.empty();
      this.panelEl.setAttribute("aria-labelledby", this.buttons[this.activeIndex].id);
      this.options.renderPage(this.panelEl, page);
    });
  }

  private createTab(page: SettingsPageDefinition, index: number): void {
    const tabId = `docwen-settings-tab-${this.instanceId}-${page.id}`;
    const button = this.tabListEl.createEl("button", {
      cls: "docwen-settings-tab",
      text: page.name,
      attr: {
        "aria-controls": this.panelElementId,
        "aria-selected": "false",
        id: tabId,
        role: "tab",
        tabindex: "-1",
        type: "button",
      },
    });
    button.addEventListener("click", () => this.activate(index, false));
    button.addEventListener("keydown", (event) => this.onKeyDown(event, index));
    this.buttons.push(button);
  }

  private activate(index: number, moveFocus: boolean): void {
    if (this.options.pages.length === 0) return;
    const nextIndex = (index + this.options.pages.length) % this.options.pages.length;
    if (nextIndex !== this.activeIndex) {
      this.activeIndex = nextIndex;
      this.buttons.forEach((button, buttonIndex) => {
        const selected = buttonIndex === nextIndex;
        button.setAttribute("aria-selected", String(selected));
        button.tabIndex = selected ? 0 : -1;
      });
      this.renderActivePage();
    }

    const button = this.buttons[this.activeIndex];
    revealSettingsTab(this.tabListEl, button);
    if (moveFocus) button.focus({ preventScroll: true });
  }

  private onKeyDown(event: KeyboardEvent, currentIndex: number): void {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const isRtl = this.tabListEl.ownerDocument.defaultView
      ?.getComputedStyle(this.tabListEl).direction === "rtl";
    let targetIndex: number;
    switch (event.key) {
      case "ArrowLeft":
        targetIndex = currentIndex + (isRtl ? 1 : -1);
        break;
      case "ArrowRight":
        targetIndex = currentIndex + (isRtl ? -1 : 1);
        break;
      case "Home":
        targetIndex = 0;
        break;
      case "End":
        targetIndex = this.options.pages.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    this.activate(targetIndex, true);
  }

}
