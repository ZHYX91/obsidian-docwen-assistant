---
source_language: zh-CN
translation_status: source
---

# DocWen Assistant — 测试策略

[English synced translation](testing-strategy.md)

Obsidian 桌面集成工作流从本次待验证的源码构建 DocWen Assistant，并按 `acceptance/desktop/projects.json` 中的固定提交构建其他六个插件，然后在隔离显示环境中启动最低支持版本的官方 Linux 宿主。临时配置用于核对七插件共同加载、设置页、编辑内容落盘、窗口迁移，以及从助手侧栏导出 Word 的整条路径。验收会选择模板，通过系统文件夹窗口指定输出位置，核对导出预览后确认，并独立打开生成的 DOCX 检查正文。工作流记录每个插件的源码树和实际安装包的摘要，可在临时 Vault 中复跑。

## 原则

测试按可声明的证据层分开。源码单元测试、模拟进程集成、固定 DocWen 包、真实 Obsidian 宿主、人工 Office 检查和公开发布状态不能互相替代；跳过项与外部门槛必须保留为未证明。

Word 导出回归覆盖四规则显式覆盖、全部关闭、缺失或畸形能力 schema、关闭校对后的旧后端兼容、取消与转换失败、确认时配置快照、表格排除及独立 Markdown 侧栏行为。打包后端和 Word 批注渲染仍需独立验收。

## 源码自动测试

引用图片回归使用精确作者字节与空宿主 embed/link cache，把完整式、折叠式和快捷式标记绑定到宿主选择的资源，并核对读取去重。有明确相对路径的行内图片覆盖公式闭合、未闭合、缺少目标和缓存冲突。仅写文件名的行内图片和 Wiki 标记仍要求精确缓存。字面和远端图片语法不声明或读取本地图片资源，其本身也不阻止 Assistant 的转换准备。陈旧目标、重叠或错位记录、有歧义的 URI 到 linkpath 编码、资源限制、取消和源冲突均在转换前失败。这些模拟宿主用例仍须另做真实 Obsidian 验收。

Vitest 覆盖固定 LOCALAPPDATA 执行别名、PATH 相对启动目标拒绝、手动路径启动目标、独立 `gui open` 控制进程及其 CLI protocol 3 成功信封、连接取消与去重、两侧 Machine 协议/最低产品版本诊断、旧能力结果抑制、预加载去重与重试、连接状态迁移与展示、framing、Machine 进程、取消、Bundle v3 校验与其他 schema 拒绝、能力投影、动作、Vault 快照与事务、设置、本地化、运行时释放和发布治理。直接 Markdown 校对必须固定为 `validate.markdown` 与 `docwen.proofread_report.v2`，并明确证明它不经过 Markdown→DOCX 后处理链。设置用例证明规范化纯净且幂等、无版本／v1 数据到 v2 的迁移幂等、默认值各自拥有独立副本，以及遇到更高版本 schema 时启动和后续均零写入、未知字段保持完整、四页签界面明确只读。资源测试通过声明输入路径覆盖跨目录短 Wiki 链接、带空格文件名、重复出现去重、精确原文字节与绑定，以及缺失/不支持/超限资源。通用 capability 与 client 测试继续验证正式的 `neutral_document + numbering_export_plan` 输入合同，Assistant 不再生成这种快照。负例应证明错误发生在任务规划或写入之前，并验证失败后的资源清理。 Machine 生命周期回归还必须在 Linux x64/arm64 使用真实 native owner 与受控子进程，在 query、task/execute 与已接收任务的 task/cancel 写入前关闭读取端，观测真实写入帧与 EPIPE，证明不会产生未处理异常、等待者会在有界时间内结束、不会生成额外 staging 输出，并回收已拥有的跨 session 后代。 真实 Windows Job 生命周期测试由 Core 拥有；Assistant Windows CI 验证 managed 就绪握手、取消、超时、清理未确认的阻断和临时 EXE 代码的移除，配对实包验收再验证正式 CLI。这些进程级证据仍不替代 Obsidian 宿主验收。结果目录发布测试在最后一次碰撞检查与实际发布原语之间设置确定性屏障，让外部写者分别创建空目录和含用户字节的非空目录；两种情况都必须拒绝、保留目标目录身份与用户字节，并只清理自己的暂存目录。Linux x64 Node-API helper 的公开来源、C 源 SHA-256、内嵌二进制 SHA-256 与 Node-API 下限也由源码测试固定。

校对生命周期和视图状态测试使用每例独立的 happy-dom 文档，只通过小型适配器模拟 Obsidian 的 DOM 扩展方法。测试触发 DOM 点击并验证真实属性、节点连接、当前焦点和滚动状态，不再依赖创建元素时记录的参数。集成用例一起运行真实插件的 saveSettings、AssistantView 和 OperationCoordinator，覆盖初始空状态、同一任务取消、语言切换、外部焦点与视图关闭后重开。大报告用例以 10,000 个问题验证首次 DOM 有界，分批访问所有问题，并检查键盘焦点、滚动、排序、RTL 本地化、新报告重置及旧控件失效。原有来源摘要和视图归属用例继续保留。DOM 夹具不代表浏览器布局或真实宿主验收。

格式检测动作回归使用完整的最小 DOCX 夹具、真实 Vault 快照与 capability 输入形状检查，覆盖错扩展名的取消和继续、双向 source kind 变化、检测/路线信息陈旧、规范副本复检不匹配、取消，以及发布前的来源身份和内容冲突。这些单元用例模拟 Machine 检测和转换。固定包门另运行真实导出动作、快照、client 和精确 Core 进程，将完整 DOCX 复制为 `.txt`：继续后必须产出含预期段落和表格的 Markdown，取消不得创建规范副本或输出，确认或复核时来源内容改变、复核时文件身份替换均须阻止发布；原夹具及应保持不变的来源字节另行核验。固定包层仍模拟 UI 对话框，不能替代真实宿主验收。

源码回归另覆盖最后一次读取后的关闭文件 stat/modify 事件、两个资源扫描器与声明输入 builder 的 raw HTML 字面内容所有权及真实外部资源身份（含容器边界、目的地址／标题中的反引号、行内注释、引用式图片与图片标签中的代码）、正式 health `status/reason`，以及合法 67 帧进度流的逐字节、逐帧、随机和合并 stdout 分块。Linux x64/arm64 原生 CI 独立重建内嵌 owner 两次，并覆盖 setsid/double-fork 后代、root 退出/崩溃、两层 supervisor 各自崩溃，以及 outer owner 死亡时尚未 exec 的停止子进程。真实进程状态、心跳停止和无关 sentinel 存活共同证明清理；仅 PID 存在不足以证明。源码负控证明未知架构在 image 写入或 spawn 前拒绝；native adapter 覆盖正常完成、中止、释放、query／task execute／已接收任务 cancel 三阶段的真实 EPIPE 与 owner 未确认后禁止重试，已退役的 JavaScript procfs／进程组路径没有生产入口。拓扑夹具使用显式 release 保留正常退出／root 崩溃前的存活基线，心跳和 sentinel 不自行过期，double-fork 元数据在完整关闭后原子发布。逐例持久诊断保存 stage、流／control、退出、PID 身份与状态、元数据和心跳快照以及原始／清理错误；metadata 与 owner-close 等待各保持 6 秒。受控原生测试不建立真实 Obsidian、Gateway 或 Mermaid 渲染验收结论。

公共转换 client 回归在发布前实际验证 Bundle，覆盖单 DOCX/XLSX、已有目标、最终不存在检查后出现的外部文件、源 guard、输出编辑器拒绝、取消、父目录变化、不一致平铺 Bundle，以及附件资源独立拥有的完整 Markdown 目录。这些源码测试不建立固定 Core 或 Obsidian 宿主验收证明。CSV 不是 Assistant 的转换目标。

侧栏入口用例验证无文件／未配置时可打开、并发打开合并、已有及 deferred leaf 复用、失败后重试，以及关闭／卸载期间旧请求失效。真实 DOM 用例通过独立动作验证当前文件在点击时重新核对、侧栏获得焦点后仍使用所属窗口最近的有效文件、另一窗口的焦点不会改变本窗口对象、非 Markdown 或无文件的禁用状态，以及重复打开保留有效结果、焦点和滚动。校对期间 GUI 按钮保持独立，旧视图按钮不能在重开后执行。十二种语言检查单页区域与按钮标签、语言和 RTL 方向；两列至单列的自适应、窄栏换行、较矮窗口滚动和 44 px 目标另由浏览器与真实宿主验证。

逐笔记报告回归必须沿真实侧栏刷新与校对入口验证 A→B→A、零问题成功缓存、未校对空状态、未保存编辑与阅读视图失效、已知规则与连接环境变化、语言切换保留、过期结果禁止定位，以及切换时不自动调用校对。迟到 A 结果不能替换 B；旧任务、已关闭视图、取消和同路径新文件不能恢复旧结果。关闭重开侧栏需恢复仍有效的报告与展示位置，卸载清空；缓存单元测试另外覆盖条目与序列化字节双重预算、LRU 淘汰和超预算报告仅当前可见。内存测试不把序列化字节预算表述为实际 RSS 限制，DOM 测试不代替原生布局验收。

图片预算回归调用导出实际使用的 declared 快照入口，验证已知单张或累计超限时不读取该图片、缓存低报时仍按实际字节拒绝、空内容拒绝、恰好达到预算的重复引用只读取一次，以及读取期间取消。超大文件预检使用小字节哨兵，不以宿主内存耗尽作为测试手段。

编号输出回归使用合成后端返回，执行真实 Bundle 校验、客户端与宿主写入事务。错误文档媒体类型、资源／片段、非 primary 或非首选条目、额外产物以及非法／截断 UTF-8 都必须保留打开的缓冲区和关闭的笔记，不执行保存或发布。合法空文本、BOM、CRLF、非 ASCII 字符以及跨流分块的 UTF-8 字符保持原样。引用图片覆盖完整式、折叠式、快捷式、标签规范化及首个定义优先。Wiki 缓存缺失或图片缓存记录冲突时，转换前即拒绝。无缓存的本地引用式图片使用当前声明和宿主解析。无缓存的行内图片只按明确相对路径精确查找一次。代码与 raw HTML 仍排除在外。

## 仓库质量门

`npm run check` 在锁定工具链下运行运行时检查、lint、格式、README 与稳定文档合同、覆盖率、类型检查、构建、制品检查和高风险依赖审计。格式与双语脚本必须实际读取仓库内容，不能是无操作占位符。 制品检查还会核对 Linux helper 锁定的来源、源码/二进制摘要，并要求构建后的 `dist/main.js` 保留完全相同的内嵌 payload；这只能证明 payload 已进入 bundle，不能证明它已在 Electron/Obsidian 中成功加载。

本地诊断命令明确区分测试范围：

- `npm run test:settings-browser` 使用 Chromium 分别在三种宽度、两个书写方向下渲染下拉框和宿主的隐藏测量控件。可用 `CHROME_BIN` 指定浏览器。
- `npm run test:source` 运行 Linux Machine 生命周期文件以外的源码测试，仍会运行 Python 夹具辅助测试及当前平台的发布 helper 测试；这不证明 Machine 进程清理。
- `npm run test:native:linux` 在 Linux x64/arm64 上测试 Machine 进程的启动和清理。开始前会检查内嵌的进程管理程序、`/usr/bin/python3` 的 pidfd 支持，以及能否从 `/proc` 读到测试进程自己的 PID 和子进程列表（`/proc/self/task/<pid>/children`）。接着会启动一个独立会话中的子进程，核对父子双方看到的进程信息，再通过启动时取得的进程句柄清理它。任一步失败，测试都会停止，输出失败原因，并将详情保存在临时目录的 `prerequisites.json` 中。
- `npm run test:native:windows` 在 Windows 调用哈希绑定的配对实包门禁；原生 Job 测试由 Core 拥有，没有候选不能算实包验收通过。

`npm test`、`npm run test:coverage` 和 `npm run check` 保持默认完整测试集。仅源码测试通过不能替代受支持宿主上的原生进程验证。前提检查不会延长生命周期等待期限，也不会跳过失败环境。

Linux 发布包验收工作流在 Ubuntu x64 上使用正式发布的 CLI 运行现有包级测试，固定压缩包 SHA-256 和解压后的可执行文件身份。可以选择分支手动触发，更改该工作流、验收入口或所列夹具时也会运行。

## 固定 DocWen 包

使用符合[平台版本要求](cli-integration.md)的完整 Windows 或 Linux x64 软件包，运行 `npm run acceptance:docwen-package`。验收脚本核对 CLI 可执行文件的绝对路径、字节数和 SHA-256，再在 Machine 初始化时核对确切的稳定版本号。[软件包验收说明](../acceptance/README.md)列出了需要设置的四个环境变量。

软件包用例检查 Machine 健康状态、文件准入，以及 Markdown 转 Word 能力声明的 `source` 和 `linked_resource` 输入。实际转换覆盖 7 至 9 级扩展标题、脚注与尾注、嵌入图片的原始字节、Unicode 路径、单个 DOCX 的发布、Markdown 文档节点，以及连续导出到同一父目录。Markdown 往返用例还会检查业务输出列表是否排除了节点清单。常规源码测试会跳过这些软件包用例。显式运行软件包验收时，缺少候选信息或核对不一致都会导致验收失败。

## Obsidian 宿主

完整的真实宿主验收计划包括最低支持的 Obsidian 1.12.7、引入新版设置 API 的 1.13.x 以及最新桌面稳定版的顶部页签界面，并各自使用全新隔离 Vault/profile。人工矩阵包括默认与第三方主题、16/20 px 界面字号、中英文标签、窄布局、键盘与 RTL 导航、保存失败恢复、入口、侧栏取消、文件菜单、进程零残留和 `data.json` 保留。应记录实际运行的环境；自动 DOM 测试不能证明整个矩阵已经完成。

桌面集成工作流固定 Obsidian 1.12.7、1.15.1 安装包哈希与 Core 0.24.2 软件包。`acceptance/desktop/projects.json` 将各兄弟插件固定到一个提交或有序提交列表。组合只发生在一次性检出中，冲突会使构建失败，远端分支保持原状。两种截图模式都遍历浅色主题下所有可选界面语言的全部标签、深色主题下的英文标签和各滚动位置，并校验设置布局、含 RTL 的真实 Home/End 导航、Assistant 导出确认及交付 DOCX 内容。截图和按键跟随控件所在文档，包括新版宿主的独立设置窗口。这些自动检查不代表其余人工矩阵、翻译语义、屏幕阅读器行为或移动端兼容性已经通过。

工作流默认保留代表性设置截图，包括明暗主题各英文标签的首屏、窄窗设置的全部滚动位置，以及阿拉伯语和简体中文第一个标签的首屏。手动运行工作流时将 `settings_screenshots` 设为 `full`，可保留设置页的完整图集。两种模式均尝试保留原生菜单、业务流程和失败现场的截图。报告记录设置页遍历、布局测量、截图标签和设置检查耗时。上传的证据也把各安装文件绑定到源码提交、树与 SHA-256。失败时保留中间结果和窗口诊断。

## 人工兼容矩阵

Windows 人工检查需要覆盖 Microsoft Store 安装、别名禁用与启用、Store 升级、卸载恢复、便携版回退、DocWen GUI 激活、原生目录选择对话框、Word/Excel/Markdown 输出、编号冲突和可见校对。Linux x64 人工检查另行覆盖手动包选择、Machine/GUI 控制和真实结果目录导出；Ubuntu 源码 CI 对 Node-API helper 与 no-replace 竞态的通过不能替代真实 Obsidian Linux 宿主验收。若依赖 Office 或真实文档呈现，应单独记录应用版本、样本、候选哈希与人工结论。

## 安全夹具

测试只使用合成文件、临时目录和专用 Vault。禁止把普通或生产 Vault 当成测试目标；不得删除、覆盖或重建真实 `data.json`。日志与失败夹具必须脱敏路径、正文、可执行文件位置和凭据。

## 发布证据

精确 Candidate Bundle v3 摘要、一次隔离确定性 CI 重建、候选 ZIP、`SHA256SUMS`、可选产品证据、事件绑定的 authorization、tag 绑定、attestation、不可变 GitHub Release 与远端字节回读是彼此分离的发布证据；获授权的稳定版本 tag push 触发经过验证的发布工作流。source verification 绑定源码与 `dist`，下载后的 transport verification 只绑定 Bundle 字节。adapter、工作流源码与失败路径测试只证明合同存在，不证明该提交已在 GitHub 上成功执行或已进入 Community Plugins。
