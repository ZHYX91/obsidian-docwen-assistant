---
source_language: zh-CN
translation_status: source
---

# DocWen Assistant — 架构

[English synced translation](architecture.md)

## 分层

`src/main.ts` 只负责插件组合与生命周期。`src/actions/` 编排用户操作，`src/docwen/` 拥有路径、Machine 协议与 Artifact Bundle 边界，`src/host/` 封装 Obsidian、Electron 与文件系统，`src/runtime/` 管理并发与释放。顶部页签设置界面使用一个共享页面模型，且不依赖兄弟仓库。本地化使用一个共享模型。`linux-native-owner.ts` 选择绑定架构的静态原生 lifetime owner，Linux 不再回退到 JavaScript 进程组／procfs 清理；`declared-markdown-snapshot.ts` 负责声明式图片与导航输入，`vault-read-snapshot.ts` 负责源捕获与发布检查。Assistant 不生成 resolved-document 或 Number Suite interop 快照。

`src/host/assistant-sidebar.ts` 是打开或聚焦侧栏的唯一宿主入口，按发起窗口合并尚未完成的同源打开请求，只复用该窗口的侧栏，使用 Obsidian 的正式 deferred-leaf 恢复接口，并在视图关闭或插件卸载后拒绝旧请求。独立窗口没有现有助手面板时，使用公开的 `createLeafBySplit` 接口在同窗口创建面板。迟到的清理只作用于本次运行时创建且生命周期仍有效的视图，不能关闭重载后替换的视图。`src/assistant-view.ts` 在同一页中渲染上方操作区和下方当前笔记校对区；视图类型保持 `docwen-proofread-view`，旧的 activeTab 布局字段只在读取边界忽略。打开侧栏不分配校对任务 lease；显示可用导出格式可以复用导航预检查或按需进行能力发现。`ProofreadActions` 显式指定文件时，侧栏入口先在发起窗口选中或打开目标文件并显示同窗口助手，再开始校对；任务完成不重新选择文件或抢回焦点。GUI 按钮继续委托 `GuiActions`。`src/host/assistant-note-context.ts` 从侧栏所属宿主容器取得最近文件 leaf，并重新验证 FileView、TFile 和 Vault 注册身份；侧栏焦点保留来源，另一窗口的活跃文件不改变本窗口对象。

`src/runtime/proofread-report-cache.ts` 由插件运行时拥有，同一 Vault 的侧栏共享，最多保留 50 份最近报告和 8 MiB 的 UTF-8 序列化报告数据；先达到任一限制时淘汰最久未使用条目。这是缓存数据预算，不是进程 RSS 上限。单份超预算的成功报告仍可在当前视图查看，但不进入可复用缓存。缓存按 TFile 身份保存报告、正文摘要、校对环境与少量展示状态，不保存 DOM、编辑器或完整源正文。关闭重开侧栏保留缓存，插件卸载清空，报告不进入 `data.json` 或工作区布局。

当前正文摘要复用校对的换行规范化，并从唯一匹配的编辑器或阅读视图读取未保存文本；无打开视图时才读取 Vault。旧异步读取在文件切换或来源身份变化后不能更新当前报告；同一路径多编辑器歧义继续失败关闭。报告环境绑定四项校对规则、连接配置、已知 Core 版本与运行代次；界面语言不属于校对条件。环境变化使旧结果失效，手动重新校对始终执行真实任务。外部词库或配置修订没有可靠的公开指纹，不能据缓存宣称这些变化已自动检测。任务发布继续遵循原快照与视图所有权核验，切换后的旧任务不得覆盖当前笔记的展示。

## 设置升级与恢复

启动只读加载，设置归 Obsidian 管理。无版本和 v1 的数据在内存中按 v2 解释。1.x 先取非空的 CLI 路径，再取 GUI 选择，仍经常规程序校验。显式的新版路径或连接方式优先，Windows 的自动连接偏好在 Linux 上保留，本机按手动方式连接。旧表格选项 `replicate` 对应 `fill`，缺失的渲染分辨率为 200 DPI。模板在导出时选择。插件不消费未知字段，写入时保留它们。损坏、不可读或版本过高时只读显示。

首次编辑旧设置前，插件用 Obsidian 的 Vault 本机存储保留并回读原始设置对象，键为 `docwen-assistant:before-v2:` 加宿主给出的插件目录 `manifest.dir`。此记录可能包含本机路径，留在原设备，不加入报告。已有不同副本、存储不足或回读失败时不覆盖原件。每次保存先核对上次读取的数据，写入后重新读取验证。同一 App 内按队列串行执行。宿主没有跨进程条件写入接口，因此升级时应避免其他进程或设备同时写入。

保存未确认时，先核对其他设备和本机空间。外部变更后保留当前文件并重新加载插件，再重新应用所需更改。回退前保留新版本的 `data.json` 和新增资料，暂停同步，停用插件。在同一 Vault、同一设备上使用 Obsidian 的 `App.loadLocalStorage` 读取上述键，核对版本和路径，在本机把原设置对象作为 JSON 恢复到原插件目录的 `data.json`，再启用对应旧版。没有可信副本时不要用默认值覆盖原件。

## DocWen 进程边界

GUI 打开请求从排队前开始计入 90 秒总预算，队列等待上限 15 秒，剩余预算预留 CLI 初始化时间后交给 Core 等待接口与文件接收；状态查询使用更短预算。结构化失败保留 Core 错误码与失败阶段。显式打开请求优先于尚未开始的后台请求，不打断已有进程所有权。后台文件预检查串行执行。保存当前文件或任一侧栏正在显示的文件时，同一文件的连续保存合并等待 300 毫秒后刷新可用格式。保存其他文件只使对应缓存失效。侧栏复用正在进行的文件预检查，各自更新所显示文件的可用格式。过期请求不得覆盖新结果。最多保留最近使用的 128 个文件检查结果。

子进程在受限环境中继承平台资料目录变量，以及明确的 `DOCWEN_DATA_DIR`、`DOCWEN_CONFIG_DIR`、`DOCWEN_LOG_DIR` 和真值 `DOCWEN_LOG_TO_TEMP`。DATA 选择整份资料，CONFIG 与 LOG 分别覆盖各自组件。相对路径在启动子进程前按父进程工作目录解析；无关变量与凭据不传递。

Windows 自动模式验证并从安全临时工作目录启动固定的 `%LOCALAPPDATA%\\Microsoft\\WindowsApps\\docwen.exe` 执行别名，由 Windows 解析已安装的包；插件不枚举包目录、不使用裸 PATH 命令、不持久化带版本的包路径。手动模式在 Windows 把用户选择的 DocWen 文件夹、`DocWen.exe` 或 `DocWenCLI.exe` 解析为同目录的精确 CLI，在 Linux 把文件夹、`DocWen` 或 `DocWenCLI` 解析为精确 CLI；Linux 不使用自动别名发现。转换、校对、编号、能力发现和连接检查等内容操作以 `shell: false` 启动 `serve --stdio`，使用规范 `Content-Length` framing 和 JSON-RPC 2.0，并验证 Windows 上 DocWen 0.23.0 以上（Linux 为 0.17.0 以上）、Machine Protocol 2.0、Artifact Bundle v3 与服务身份；产物版本绑定同一会话，候选验收可另外固定精确产品版本。应用状态和“启动/打开 DocWen”走独立的本机 `gui status --json` 与 `gui open --json` 控制命令并校验 CLI protocol 3 成功信封，不先协商 Machine，因此后台协议不兼容不会阻止打开桌面应用。

## 请求数据流

标题编号只接受一个媒体类型为 `text/markdown` 的主文档。它必须是唯一的首选条目，角色为 `primary`，且没有附带产物或关系。平铺的 Artifact Bundle 和 Core 返回的单文档 Markdown 节点均须符合[编号输出契约](cli-integration.md)。客户端在发布前核验该契约并严格解码 UTF-8 流。宿主在编辑器事务或 Vault 写入前独立检查 UTF-8，保留原有的 BOM、换行和有效 Unicode。宿主还会在写入前核验文件身份、检查原文是否被其他操作修改，并在写入后核对结果。

引用图片的缓存覆盖还要核对当前定义目标。即使图片标记和偏移未变，修改或删除定义也不能复用旧资源。转义、字符实体与 URI 编码在各自边界只处理一次，缓存编码有歧义时拒绝继续。无缓存引用目标先分离 URI 查询和片段，再对各路径段解码一次后交给宿主解析；编码后的分隔符、定界符或百分号仍要求精确 cache，不猜查其他路径。字符实体通过离线的宿主 DOM 解析器解码，输入限定为经过校验的单个实体，不增加运行依赖，也不向页面插入内容。

解析器识别出本地图片后，匹配的缓存记录仍须指向图片文件。若目标不存在或缓存指向其他类型的文件，将停止导出；图片地址带有查询参数或经过编码的扩展名时也遵循这一规则。

健康检查投影正式的 `status` 与可为空的 `reason` 字段；仅 `all_ok` 决定总连接健康。受限传输队列只合并同一任务连续、有效且严格递增的进度通知，因此合法 stdout 分块不改变任务结果。控制与终态消息保留，畸形或非单调进度不会被合并掩盖。

固定版本的 CommonMark 语法树负责代码、raw HTML、注释、目的地址与标题的所有权；Obsidian 扩展将 Wiki 链接目标和数学公式识别为各自独立的语法单元。笔记开头的 `---` 可以是属性标记，也可以是水平线。先找到第一行独立的结束标记（`---` 或 `...`），再检查其中的内容。空属性块或 YAML 键值映射里的链接不参与资源收集。两条水平线之间的正文、标题、列表以及格式有误的 YAML 都保留为 Markdown 正文。Obsidian 注释保留各自的源码范围。资源扫描器与 cache 过滤共用这些所有权，不改写源字节或 UTF-16 位置。活动行内图片、完整式／折叠式／快捷式引用图片及标签中含代码的图片继续参与声明；字面的 Markdown 外观文本不贡献绑定。Wiki 图片与普通 Wiki 标记须有精确缓存。宿主缺少图片嵌入记录时，本地引用式图片可使用当前语法树解析的定义，行内 Markdown 图片可用相对于来源笔记的明确路径精确查找。原始缓存中的重叠范围或错位的相同标记会阻止这两种回退。关闭文件发布时，同步 stat/修订与 Vault modify 事件守卫跨越目标检查的异步等待；内容哈希、路径、TFile 与打开编辑器身份校验继续保留。这只观察宿主可见的修订，不承诺与尚未派发宿主事件的任意外部文件系统写入形成原子事务。

Assistant 界面语言只控制自身文案与方向。资源查询可以请求本地化显示名称，但转换请求使用稳定资源 ID，不把展示偏好复制成任务 `locale`；未指定的任务语言遵循 Core 输出设置。模板、显式 OCR 选择和校对规则各自拥有独立配置。同一固定任务不会因切换 Assistant 界面语言而改变选项。

优化选择通过 `optimization_id`、输入形状、输出媒体类型与可用性，把资源 ID 绑定到可执行的
`transform` 能力。`conversion-selection.ts` 按已准备的输入 handle 核验选定能力；动作把已发现能力
传入执行，不重复发现查询。优化不可用或存在歧义时不能退回普通转换。参数集合由选定能力定义，
完整预转换链则由 Core 在接受任务时再次核验。

动作先从按路径唯一匹配的已打开 Markdown 编辑器（包括后台分栏）取得隔离快照；不存在该编辑器时才读取 Vault 文件，同一路径同时打开多个编辑器则失败关闭。随后生成具备类型、媒体类型、规范逻辑路径、大小与 SHA-256 的输入 handle。检查和 capability 决定是否支持动作；plan 与 execute 使用同一能力和输入事实，不能从扩展名或 route id 推断支持。

导出先用初步快照确定可选模板或优化方案。选择完成后，Assistant 会重新读取同一个 Vault 文件，为最终确认和转换生成快照。选模板或目标目录时的编辑会纳入这次快照。最终确认和 Machine 请求使用这份快照及其能力检查结果。

格式不匹配要求确认时，“继续”把检测出的媒体类型与所选能力的 source kind 绑定到当前快照及所选 source slot。随后由 `VaultReadSnapshot` 在自有临时工作区内创建同字节、使用检测格式规范后缀的副本。Core 必须重新检查该副本并返回 `allow`，且格式、媒体类型、大小和 SHA-256 均匹配，才进入复核或转换。若接受的格式为 Markdown，导出 Word 时将按原笔记在 Vault 中的位置收集图片和链接绑定。原始隔离源、公开逻辑路径、声明资源绑定及 Vault/编辑器发布身份保持原样。“取消”不创建规范副本、不启动转换；来源检查和输入形状校验仍然执行。消费者不发送 Core 私有确认元数据，也不自造 Machine 选项。

Markdown 转 DOCX 时，Assistant 通过 source-native `convert.markdown_source.to_docx` Machine capability 发送精确的隔离 Markdown 快照。笔记中明确写出的图片嵌入由 Obsidian 宿主解析器选择目标，并作为具有规范逻辑路径、媒体类型和已认证字节的 `linked_resource` 类型化输入复制到隔离工作区。普通本地 WikiLink 同样使用 Obsidian cache 的精确 UTF-16 源范围和解析结果；当前正文中的活动 WikiLink 若没有对应 cache 记录会失败关闭。已解析导航不会复制目标笔记，也不会暴露 Vault 绝对路径，而是绑定为 `obsidian://open` URI。短 Wiki 名称、跨目录链接和带空格文件名均遵循 Obsidian 自己的解析结果；Assistant 不枚举 Vault，也不要求 DocWen 按文件名搜索目标。capability 声明的 `markdown_resource_bindings` 选项将完整源 SHA-256、原始图片标记及可选普通 WikiLink 导航标记分别绑定到已声明资源逻辑路径或导航 URI；未声明此选项的旧 capability 无法接收这些映射。Wiki 图片与 Markdown 图片仍分别遵循各自的处理策略。Markdown 笔记嵌入展开仍不属于普通导航合同。

本次导出的编号由转换请求拥有，而不是由任何已安装的编辑插件拥有。Assistant 会随请求发送清理/保持选择、可选的编号方案 ID、标题序号渲染模式；Markdown 扩展开关使用 DocWen 的有效配置。DocWen 的 source-native consumer 直接从作者 Markdown 解释 Number Suite 题注/引用方言，并应用本次选择的 DocWen 编号策略。因此安装、停用或配置 Number Suite 都不能改变其他输入完全相同的 Assistant Word 导出结果。

provider-neutral 的 `resolved_document` + `numbering_export_plan` capability 仍作为独立的 exact-two 接口，供已经拥有完整已解析语义/编号计划的消费者使用。普通 Assistant Word 导出不使用 Number Suite `interop.v2` 的 `enabled`/`derivedNumber` 状态，也不走该 resolved-provider 路线。Number Suite 的 interop API 仍可供独立校验或其他消费者使用，但不是 Assistant 的转换 authority。在作者 Markdown、声明资源和显式 DocWen 转换参数相同的前提下，直接 DocWen 与 Assistant→DocWen 的可观察目标、编号、引用和往返声明必须一致。

声明式 Markdown 输入的图片总预算为 6,000,000 字节。每个唯一图片在读取前先按宿主已知文件大小检查剩余预算，读取后再核对实际字节数并拒绝空内容；缓存大小过期不能绕过实际字节检查。重复引用只读取一次并计入一次预算，取消后不继续构建资源输入。在图片快照准备完成时，Assistant 会核对每个图片路径仍指向最初解析到的文件。读取图片内容前，先核对源文件和去重后的图片总数是否符合 Machine 的输入数量上限。

在文件或目录最终发布前，助手会再次核对源文件，并重新检查目标位置是否有打开的 Markdown 视图。即使目标编辑器是在异步准备产物期间打开，也会保留其未保存内容。

## 产物与提交

DocWen 只写请求拥有的 staging 目录。Assistant 校验 Bundle v3 身份、图、逻辑路径、角色、关系、普通文件身份、大小与 SHA-256。`docwen.artifact_layout.v1` 转换只接纳与请求目标一致的单个 DOCX 或 XLSX：只有一个首选 primary document，ordinal 为零，没有其他产物或关系，`logical_path` 与 `suggested_name` 是相同的便携文件名。在所选父目录准备文件，以原子 no-replace 硬链接发布。Markdown 和组合输出要求 `docwen.document_node.v1`：在所选目录内准备完整逻辑目录，并以单次原子 no-replace 目录重命名发布；已有结果目录以及最终检查后由外部写者创建的空或非空目录都拒绝覆盖。Windows 使用系统目录重命名的 no-replace 行为；Linux x64 使用随 `main.js` 内嵌、运行时校验 SHA-256 与 Node-API 8 下限的最小 `renameat2(RENAME_NOREPLACE)` 边界，不增加新的插件运行时资产，也没有仓库间运行时依赖。Linux 不支持的架构、运行时、内核或文件系统在发布前失败关闭。普通转换无需节点 JSON，字节数、哈希与关系来自已校验的 Bundle。界面只列业务输出，绑定的布局清单和图片资源不计入输出数量。两种发布形态都在最终原语前复核父目录身份、准备好的文件、取消状态和同步源 guard；都不替换已有目标。

source-native Markdown 转 DOCX 包含一个首选 DOCX 和一个 primary entry，大小与 SHA-256 保留在已验证的 Bundle 中；普通转换无需节点 JSON，不包含原文伴随文件。反向转换读取独立 DOCX。合法的无编号引用保留已解析目标，以空 cached_number 表达没有编号，显示 Alias 或当前标题。

`output-files` 负责文件发布和回滚，`output-directory` 负责完整结果目录，`operation-outcome` 限定每次操作只能尝试一次实际提交。宿主回调不能不提交就报告成功、重复提交，或让已经完成的发布进入回滚。备份、锁、任务 staging 和输入快照清理失败随结果返回结构化警告；清理对象身份变化时保留对象。提交前清理失败不能覆盖原始错误。

## Vault 写入

导出在转换前记录所选父目录身份，并在该文件系统的自有空目录上探测原子发布及拒绝覆盖的能力。预检失败会在 Machine 转换前停止，提示选择其他输出目录或检查权限。探测结果不缓存，也不替代提交检查。发布前再次核对父目录、源快照和准备好的文件字节，拒绝已存在的输出目标或该目标及其结果目录内打开的编辑器，并在原子 no-replace 发布前检查取消状态。最终碰撞检查只用于尽早给出清晰错误；安全性不依赖检查与重命名之间没有外部写者。父目录中的其他文件或编辑器不阻止导出。

校对只读取报告。编号在隔离文件中生成，并由 `VaultWriteTransaction` 比对原快照及按路径唯一匹配的 Markdown leaf、view 与编辑器状态，同时核对原 TFile 对象、未变的路径、当前 Vault 注册与 view.file 身份；只有全部仍一致时才经 Editor 或 Vault API 一次提交。出现第二个匹配 view、打开/关闭状态切换、插件卸载、视图关闭或冲突都会取消或拒绝写入。

导出与校对读取当前 Markdown 模式的文本。阅读模式下，隐藏的编辑器可能保留旧内容，因此快照读取 Markdown 视图数据，并在交付前重新核对模式与内容。标题编号会将同一面板切换到编辑模式，核对文件身份及切换前后的文本，再开始处理。

编辑器缓冲区或 Vault API 确认预期内容后，保存调度失败或后续身份变化返回警告。宿主已接收内容但未确认写入时，结果明确为未确认，不自动重试；编辑器缓冲区确认不代表内容已经持久化到磁盘。

## 生命周期与资源

转换任务内的源文件复检、必要的能力发现、计划与执行共用一个已初始化 Machine 进程。准备阶段查询保留 30 秒响应期限，并受该任务会话默认的十分钟预算约束。此前的动作检查、文件系统准备和用户选择不在该会话预算内；直接 Markdown 校对先在独立查询会话中识别源文件，再启动任务会话。校验结束后关闭进程，不跨会话缓存进程；输入和发布完整性检查保留。

任务具有超时、协议帧与队列上限、stderr 上限和显式取消。Machine stdin Writable 的异步错误（包括对端关闭读取端后延迟出现的 `EPIPE`）进入同一会话失败队列，拒绝等待者并触发幂等、有界的进程树清理；`stdin.end()` 已发生后到达的取消不会再次写入已结束流。任务接收后取消会发送 `task/cancel`，必要时终止插件拥有的进程树。改变 DocWen 目标会取消活动工作，并按同一代际重置连接检查、能力投影、文件缓存和待完成预加载；失效请求不能恢复旧状态。运行时 disposer、操作协调器和设置保存队列在卸载时必须停止观察者、释放视图并等待或终止拥有的工作。

Windows Machine 使用正式安装的 DocWenCLI 0.23.0 以上提供的 `serve --stdio --managed --parent-pid PID`。CLI 内部监督进程通过 `PROC_THREAD_ATTRIBUTE_JOB_LIST` 在挂起工作进程创建时原子绑定私有 Job，启用 `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` 并禁止脱离；父进程消失或工作进程退出时终止 Job，并确认活动进程为零。Assistant 在收到 `DOCWEN_PROCESS_OWNER_READY:1` 后才发送初始化；取消和卸载只终止当前持有的 CLI 监督进程。插件不再内嵌或生成 Windows 辅助 EXE，也不按历史 PID、进程名扫描或使用 taskkill 清理。Linux 原生 owner 保持原契约。

Windows 启动失败的可分享诊断保留固定组件名 `DocWenCLI`、限定阶段和系统错误码，不记录私有路径或虚构辅助文件摘要。缺少受管启动能力时提示升级 Core；无法确认清理时继续失败关闭。错误码和成功重试不能单独证明安全软件误报，兼容性结论必须来自对应候选的实际观察。

仅在尚未创建子进程时，对 Windows 短暂共享／锁定错误进行最多五秒的重试，仍受当前操作期限约束。确认空 Job 已关闭后，报告启动失败而不锁住会话队列；目标启动后清理未确认时，仍阻止后续启动。进程创建成功后绝不重放操作。

导出和编号任务持续拥有选择窗口直至写入结束，选中条目不会启动脱离当前生命周期的任务。取消、新任务替换和卸载会关闭插件选择窗口及格式确认框，已排队的旧选择也失效。系统目录对话框可能保持打开直至用户关闭，但取消后返回的路径不会继续执行。文件菜单能力发现也由同一协调器管理，卸载后的菜单回调不能再调用操作。

宿主正常退出时，通过 Obsidian 公开的 `Workspace.quit` 任务收集器等待取消后的操作收尾。每项动作的 `finally` 完成前持续记录其收尾状态，包括已被替换或先前卸载时取消的任务。等待最多十秒，避免未返回的原生对话框或文件系统操作无限阻塞退出；超时写入日志。强制终止、未触发退出事件或断电不保证临时文件清理。

Linux x64/arm64 Machine 会话使用内嵌于 `main.js`、独立校验的 ELF。两层原生 subreaper 均处于业务 session 外，收养跨 session 后代，并仅通过 pidfd 终止已认证的 wait-child。完成必须以 `ECHILD` 证明；owner 失败保持未确认并阻止该 client 实例启动新会话。Machine 启动前删除自有 image。每种支持架构均绑定各自的精确大小、摘要与 ELF machine 身份。启动器在创建进程管理程序的临时文件前检查架构，并读取回收后代进程所需的 procfs 子进程列表。该接口不可用时，操作会在启动 DocWen 之前结束。独立结果目录发布 addon 仍仅支持 x64；健康检查、校对与单文件编号可使用两种 owner。

## 信任边界

Obsidian 文档、用户路径、Machine 消息、staging 文件和 GitHub 发布资产都属于需验证输入。产品不信任扩展名、相对路径、软链接、现有目标、未经绑定的诊断或仅在 UI 中显示的版本文本。候选构建与发布位于产品 runtime 之外：仓库 thin adapter 以精确版本和 SHA-256 锁定自包含 vendored core，验收与人工授权仍属于外部证据。公开仓库绝不导入父 workspace 或 sibling 路径。

## 从属协议合同

[Machine integration contract](cli-integration.md) 冻结具体方法、capability、限制与 Bundle 消费规则。本架构文档说明组件所有权；若两者变更，必须在同一变更中保持一致。

设置分别显示应用控制与后台集成状态。详情标明已加载清单和编译运行时的版本、初始化阶段、发送及接收协议与有界服务身份。取消 GUI 控制时等待自有 CLI 进程关闭，宽限期后只终止该进程，无法确认关闭则报告清理失败；不终止桌面应用。
