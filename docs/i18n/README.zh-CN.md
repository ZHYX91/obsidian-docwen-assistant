# DocWen Assistant

[English](../../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja-JP.md) · [한국어](README.ko-KR.md) · [Deutsch](README.de-DE.md) · [Français](README.fr-FR.md) · [Español](README.es-ES.md) · [Português (Brasil)](README.pt-BR.md) · [Русский](README.ru-RU.md) · [Tiếng Việt](README.vi-VN.md) · [العربية](README.ar.md)

在 Obsidian 里就能转换文件、校对 Markdown、给标题编号。DocWen Assistant 将当前文件交给本机安装的 [DocWen · 博文简记](https://github.com/ZHYX91/docwen/blob/main/docs/i18n/README.zh-CN.md) 处理。

> **必须安装 DocWen 本体。** Windows 可从 [Microsoft Store](https://apps.microsoft.com/detail/9NR2211SJH97) 安装 DocWen 0.23.0 或更高版本，也可使用便携版。Linux 请从 [DocWen Releases](https://github.com/ZHYX91/docwen/releases) 下载并完整解压 DocWen 0.17.0 或更高版本。

## 使用要求与兼容性

需要 Windows 或 Linux 桌面版 Obsidian 1.12.7 或更高版本。Linux 上的所有导出都要求 x64，并要求文件系统能安全创建结果；只导出一个 Word 或 Excel 文件也一样。

Windows 商店版通过 `docwen.exe` 别名自动检测。手动连接时，可选择解压后的文件夹，也可选程序文件：Windows 选 `DocWen.exe` / `DocWenCLI.exe` 之一，Linux 选 `DocWen` / `DocWenCLI` 之一。连接检查如提示升级，更新 DocWen 后重试。仍可单独打开 DocWen 桌面程序。

**将 Markdown 导出为 Word 需要支持 Machine 2.1 的博文简记。** 即使连接检查通过，也可能需要升级。看到提示后，请更新博文简记再试。

## 安装

### 安装 DocWen 与插件

1. Windows 可从 [Microsoft Store](https://apps.microsoft.com/detail/9NR2211SJH97) 安装兼容的 DocWen 0.23.0 或更高版本，也可从 [DocWen Releases](https://github.com/ZHYX91/docwen/releases) 下载并完整解压 Windows 便携包。Linux x64 请从同一页面下载并解压 Linux 包。
2. 在 Obsidian 设置中打开**第三方插件 → 浏览**，搜索 DocWen Assistant 并点击**安装**。手动安装时，从[插件发布页](https://github.com/ZHYX91/obsidian-docwen-assistant/releases)下载 `docwen-assistant-x.y.z.zip`，将 `main.js`、`manifest.json`、`styles.css` 复制到 `<Vault>/.obsidian/plugins/docwen-assistant/`。
3. 手动安装后重启 Obsidian，然后在**第三方插件**中启用 DocWen Assistant。
4. Windows 商店版可自动检测。Windows 便携版和 Linux 用户请打开 **设置 → DocWen Assistant → 常规**，将连接方式设为**手动选择安装位置**，再选择解压后的文件夹或可执行文件。

**试着导出一份 Word** 打开一篇 Markdown 笔记，再打开助手侧栏。点击**导出为 Word**，选好保存文件夹，确认导出。到该文件夹打开 DOCX 即可，原笔记会保留。

### 升级时保留设置

手动升级时只替换 `main.js`、`manifest.json` 和 `styles.css`。保留 `data.json` 才能保留设置；只有想重置设置时才删除它。插件文件夹名称保持为 `docwen-assistant`。

启动时不会改写设置。首次保存旧版设置的更改前，助手会在本机为当前仓库保留并核验恢复副本。若无法保存，请保留现有文件，按[恢复步骤](../architecture.zh-CN.md#设置升级与恢复)处理。

## 功能

- 在博文简记中打开当前文件，或激活已有窗口。
- 导出 Word、Excel、Markdown，并明确选择输出目录；
- 添加或删除 Markdown 标题序号；
- 在 Obsidian 侧边栏校对 Markdown；
- 检查本机 DocWen 连接，并使用文件右键菜单命令。

## 使用

**先看当前文件支持什么操作。** 导出命令会根据文件内容和本机 DocWen 提供的能力决定是否出现；导出在选定目录保存独立输出，校对不会修改笔记。**添加／删除标题编号会修改 Markdown 原文**，提交前核对当前编辑器或已保存文件的内容；同一路径存在无法唯一确定的多个编辑器时会停止，不会猜测使用哪一个。

点击左侧图标，或执行“打开 DocWen Assistant 侧栏”命令，即可打开或聚焦助手侧栏。没有打开文件或尚未配置 DocWen 时也能打开。

侧栏在同一页中将操作放在上方、校对放在下方：

- **操作**会列出可用的导出格式，还提供**打开博文简记**和**在博文简记中打开**。宽侧栏显示两列按钮，窄侧栏显示一列。没有本地文件时，仍可打开博文简记。
- **校对**：跟随当前 Markdown 笔记。点击**开始校对**或**重新校对**运行检查；运行时同一位置提供取消按钮，排序按钮位于旁边。其他文件类型不能校对。

切换笔记只更新显示，不会自动开始校对。当前正文（包括未保存编辑）和已知校对设置仍一致时，侧栏会恢复已有结果；否则提示尚未校对或需要重新校对。另一篇笔记迟到的结果不会覆盖当前笔记的显示。

最近结果保存在当前 Vault 的有容量限制的内存缓存中。关闭并重新打开侧栏可以恢复；重载插件或重启 Obsidian 后清空，不写入笔记或 `data.json`。关闭侧栏会取消它正在运行的校对。如果在 Assistant 外部修改 DocWen 的词库或配置，请点击**重新校对**；这些变化不一定能被自动感知。

右键单击文件，打开 **DocWen** 子菜单，可查看这个文件能用的导出、校对和标题编号操作。要检查连接，请在命令面板选择“检查 DocWen 连接”。也可以选择“启动 DocWen · 博文简记”单独打开桌面应用。

若出现模板或转换预设选择，先完成选择，再指定输出目录。核对源文件、格式、保存位置和本次选项后，点击**导出**。确认框使用本次任务已取得的设置，取消不会开始转换。DocWen 返回单个 DOCX 或 XLSX 时，直接保存在所选目录；Markdown 和组合输出仍使用独立结果文件夹，保留图片与附件。完成后，可在通知中点击**打开结果文件夹**。已有输出文件和结果文件夹都不会被覆盖；“打开结果文件夹”会打开输出所在目录。

在文件列表中选中多篇 Markdown 笔记，右键选择「**将选中笔记合编为 Word**」，再选模板和输出目录。单篇和合编都会先由博文简记分析原文，列出模板需要的图片和链接。助手核对引用后，请检查合编顺序、外部图片数量和导出警告。确认后，博文简记会生成一个 DOCX 文件。

合编顺序由 Obsidian 提供。如需调整，请取消后重新选择笔记。模板字段仅取自第一篇笔记。如需保留各篇笔记的字段，请分开导出。

## 截图

桌面界面示例。校对示例使用合成笔记。

### 校对侧边栏

查看校对发现的问题，并跳回笔记中的对应位置。校对不会修改原文。

![DocWen 校对侧边栏](../assets/docwen-assistant-proofread-en.png)

### 校对设置

在图示的**校对**页签中选择检查项。DocWen 安装选择与连接检查位于独立的**常规**页签。

![校对设置](../assets/docwen-assistant-settings-en.png)

### 导出文件

选择输出格式，核对本次配置，再将结果保存到指定位置。

![DocWen Assistant 导出文件](../assets/docwen-assistant-export-en.png)

## 设置

导出 Word 前，请在 **DocWen → 设置 → 解析 Markdown**开启需要的**输入扩展**。新安装时这些扩展默认关闭，也可使用输入方向的**使用 Obsidian 扩展预设**。

| 笔记内容或操作 | DocWen 中的对应设置 |
| --- | --- |
| Structural Tables 合并单元格 | Structural Tables 输入扩展 |
| Number Suite 题注与交叉引用 | 题注与交叉引用输入扩展 |
| H7–H9 标题／带类型的尾注 | 相应的标题／尾注输入扩展 |
| Word 转回扩展 Markdown | **设置 → 生成 Markdown**: 相应的输出扩展 |

即使没有安装 Number Suite，Word 导出也能读取 Markdown 中的相应语法。导出文档的编号按 DocWen 选项生成，不直接复制 Number Suite 的纯显示编号。独立的“添加／删除标题编号”命令会修改源笔记，导出不会。

- 设置分为四页：常规、转为 Markdown、转为 Word、校对。页签可横向滚动，相关说明就在每页中；
- 界面语言默认“跟随 Obsidian”，也可以在“常规”页手动选择；
- Windows 的 Microsoft Store 版可以自动检测；Linux 和 Windows 便携版需要手动选择安装位置。连接状态会告诉你 DocWen 是否可用以及是否需要更新；
- 你可以用方向键及 Home/End 切换设置页签；触摸屏也提供足够大的点击区域。

界面语言改变 Assistant 自身的文案和布局，已打开的校对报告也会立即更新。转换语言、模板与 OCR 由任务选项和 DocWen 设置控制。

更新 DocWen 后如果找不到预期格式，先在命令面板运行「检查 DocWen 连接」，再在侧栏的「操作」区域点击「刷新可用导出格式」，重新读取当前文件可用的格式。

## 限制

- Markdown 导出为 Word 时，支持 PNG、JPEG、GIF、BMP 和 WebP 图片。嵌入 SVG 或 ICO 会导致导出停止。图片总大小上限为 6 MB（6,000,000 字节），同一张图片引用多次只算一次。
- 处理期间文件发生变化时，先检查当前文件再重新操作。如果提示无法确认是否已写入，请先到所选输出文件夹看看文件是否已经生成，再决定是否重试。

Word 往返转换有保真范围：能转换回受支持的可见内容，但不能把它当作 Markdown 原文的精确备份。未支持的语法、嵌入笔记展开和部分版式可能无法保留；请保留源笔记，并检查转回的文档。

## 隐私与安全

文件留在你的电脑上。导出、校对和标题编号时，插件会将所选文件的临时副本交给本机 DocWen。如果笔记只在一个对应的编辑器中打开，副本也会包含未保存的正文。只按需处理笔记明确引用的图片，不会遍历 Vault 搜索无关文件，也不会上传文档。

查询可用的导出格式时，插件会检查已保存文件的临时副本。选择**在博文简记中打开**时，插件会把原文件的本地路径交给桌面应用。

导出写入你选择的目录，校对不修改笔记。标题编号只有在原笔记仍位于原路径且正文未变时才写回；处理中若重命名或替换了笔记，请在当前笔记上重新执行。插件设置不保存商店包的安装路径。开发者可参阅[集成说明](../cli-integration.md)。

## 与其他插件配合使用

<details>
<summary>哪些操作会改动我的笔记？</summary>

| 项目与用法 | 显示、源文修改与输出 |
| --- | --- |
| [DocWen (Core)](https://github.com/ZHYX91/docwen/blob/main/docs/i18n/README.zh-CN.md) | 生成转换后的文件。输入扩展解释源文语法，导出设置控制输出及其编号。 |
| [DocWen Assistant](../product-requirements.zh-CN.md) | 导出保存独立输出，校对只读；明确执行标题编号操作时会修改源 Markdown。 |
| [Chrono Notes](https://github.com/ZHYX91/obsidian-chrono-notes/blob/main/docs/i18n/README.zh-CN.md) | 日历和任务视图读取索引。勾选任务或调整日期会更新源 Markdown，创建操作会新增笔记。 |
| [Property Order](https://github.com/ZHYX91/obsidian-property-order/blob/main/docs/i18n/README.zh-CN.md) | 候选设置改变菜单。重排或移动值会修改相关 YAML 列表，也可能把非文本值转成字符串。 |
| [Link Integrity](https://github.com/ZHYX91/obsidian-link-integrity/blob/main/docs/i18n/README.zh-CN.md) | 规则筛选分析结果，或改变参与分析的图连接；不会重写笔记中的链接。 |
| [Folder Nodes](https://github.com/ZHYX91/obsidian-folder-nodes/blob/main/docs/i18n/README.zh-CN.md) | 视图显示节点结构。创建、移动、重命名、合并和删除操作会改动笔记、文件夹或结构属性。 |
| [Number Suite](https://github.com/ZHYX91/obsidian-number-suite/blob/main/docs/i18n/README.zh-CN.md) | 虚拟编号改变显示。单篇笔记的设置会保存属性；写入、移除或重新编号会修改标题文本。 |
| [Structural Tables](https://github.com/ZHYX91/obsidian-structural-tables/blob/main/docs/i18n/README.zh-CN.md) | 查看表格和外观示例不修改笔记。编辑表格会写入 Markdown，转换为 Base 会创建记录文件。 |

</details>

## 开发

使用 Node.js 24.19.0 和 npm 11.17.0。

```bash
npm ci
npm run check
npm run release
```

运行时代码位于 `src/`，DocWen 边界位于 `src/docwen/`，测试位于 `tests/`；生成的 `dist/` 和 `release/` 文件不是源代码。

稳定文档：[产品需求](../product-requirements.zh-CN.md) · [交互规范](../ux-spec.zh-CN.md) · [架构](../architecture.zh-CN.md) · [测试策略](../testing-strategy.zh-CN.md)

仓库治理：[变更日志](../../CHANGELOG.md) · [贡献指南](../../CONTRIBUTING.md) · [安全策略](../../SECURITY.md)

## 支持

在 Obsidian 内需要帮助时，打开 **常规 → 帮助**，选择 **使用指南** 或 **报告问题**。

- 使用咨询、问题反馈和建议请提交到 [GitHub Issues](https://github.com/ZHYX91/obsidian-docwen-assistant/issues/new/choose)。
- Obsidian 之外的转换、OCR、校对或 CLI 行为请提交到 [DocWen Core Issues](https://github.com/ZHYX91/docwen/issues)。
- 漏洞和敏感安全问题仅通过 [GitHub 私密漏洞报告](https://github.com/ZHYX91/obsidian-docwen-assistant/security/advisories/new)提交。
- 仅仓库所有者和受邀协作者可提交拉取请求（PR）。

公开发布前请移除私密文档内容、文件和 Vault 路径、CLI 日志、可执行文件位置及凭据。

## 许可证

MIT © ZhengYX
