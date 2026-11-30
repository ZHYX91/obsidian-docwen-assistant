---
source_language: zh-CN
translation_status: source
---

# DocWen Assistant — 产品需求

[English synced translation](product-requirements.md)

## 产品定位

DocWen Assistant 是 Windows 与 Linux 桌面端 Obsidian 插件，将当前笔记或用户明确选择的 Vault 文件连接到本机 DocWen。Windows 支持 Microsoft Store 自动检测或手动包路径；Linux 使用手动包路径。它面向希望在 Obsidian 中启动 DocWen、转换文档、管理单文件标题编号和查看校对建议的用户。

## 兼容性前提

插件要求 Windows 或 Linux 桌面端、Obsidian 1.12.7 或更高版本，以及 Windows 上的 DocWen 0.23.0 或更高版本（Linux 为 0.17.0 或更高版本）。Windows 可使用 Microsoft Store 安装版或完整解压的便携包；Linux 使用手动选择的完整解压包。Linux 上的所有导出都要求 x64，包括单个 DOCX 或 XLSX。DocWen 返回输出形式前，助手就会检查文件系统能否安全创建结果目录而不覆盖已有内容。转换、校对、编号、发现和连接检查只接受 `docwen.machine.v2` 和 `docwen.artifact_bundle.v3`；其他 Bundle schema、低于最低产品版本以及不兼容的进程信封均失败关闭。启动或打开 DocWen 使用独立的本机 `gui open --json` 控制命令，不以 Machine 协商成功作为打开桌面应用的前提。

## 核心能力

- 左侧图标和独立命令打开或聚焦通用助手侧栏；无文件或尚未配置 DocWen 时也可打开，重复打开保留报告。
- 侧栏分为“校对”和“操作”两个等宽页签，并与同系列插件保持主题和键盘交互一致；记住所选页签，切换时保留报告与运行中的校对。
- 在“校对”中检查当前 Markdown；在“操作”中导出当前文件、打开 DocWen 或在 DocWen 中打开当前文件；当前文件在点击时从宿主重新取得，右键菜单与命令面板入口保留。
- 根据文件检查和 Machine capability 提供 Word、Excel、Markdown 导出；
- 为一个 Markdown 文件添加或删除标题编号；
- 在只读侧栏展示 Markdown 校对结果；
- 刷新当前校对结果所属的笔记，包括独立窗口；源文件缺失时不得静默改选其他笔记；
- 校对结果只发布到仍然打开的发起视图；关闭其他结果视图不得取消该任务，关闭任务所属视图或卸载插件则取消任务；
- 检查 DocWen 连接，并在安装、协议、健康状态或能力不可用时给出失败状态。

## 数据与写入边界

插件只为用户选择的文件创建隔离快照：优先读取按路径唯一匹配的已打开 Markdown 编辑器内容（包括后台分栏中的未保存正文），文件关闭时才读取 Vault；同一路径打开多个编辑器则失败关闭。插件不为 DocWen 枚举整个 Vault，也不上传文档。Markdown 转 DOCX 时，通过 Obsidian 宿主 API 解析声明的图片与普通本地 Wiki 导航。Wiki 标记要求精确的缓存记录。缺少图片嵌入记录时，本地引用式图片可使用当前解析的定义，带明确相对路径的行内 Markdown 图片可从来源笔记所在目录按精确路径读取。记录冲突或陈旧时仍会中止导出。Obsidian 已确定的图片字节封装为中性资源；普通 Wiki 链接封装为经源哈希认证的 `obsidian://` 导航绑定，指向已确定的笔记、标题或块。不读取链接笔记正文，不展开内容嵌入，也不向 DocWen 暴露 Vault 的绝对路径。缺失、过大或不支持的图片失败关闭；所选 capability 未声明必要的绑定选项时也失败关闭。导出目标必须由用户明确选择；校对不改写源笔记；独立编号操作只在源快照和目标身份仍一致时，通过 Obsidian Editor 或 Vault API 一次提交。CLI 不直接写 Vault 路径。

## 失败语义

无法验证已注册的 DocWen 别名或手动位置、相应边界的 CLI/Machine 响应、输入快照、Artifact Bundle、编辑器状态或目标身份时，操作必须失败关闭。能力查询失败不能伪装成“支持能力为空”，已有输出不能在未经确认时静默覆盖。

## 非目标

插件不自动下载 DocWen，不搜索任意 Microsoft Store 包目录或在设置中保存带版本的包路径，不递归寻找可执行文件，不支持移动端，不提供第二套内容处理协议，也不把当前 Vault 当成批量扫描目录或定义跨文件组合编号；独立的 `gui open` 只负责本机桌面应用控制，不承载转换数据。MD→DOCX 不提供源标题编号控制；需要修改源 Markdown 标题编号时使用独立编号动作。同一 Markdown 内没有开始、停止或重置编号的特殊语法；嵌入文件保留其自身真实编号；插件不增加编号或 OCR 专用 YAML 字段。

## 验收边界

源码测试、固定 DocWen 包测试、真实最低支持的 Obsidian 1.12.7、引入新版设置 API 的 1.13.x 以及最新桌面稳定版 宿主验收、Windows 人工检查、Linux x64 人工检查和公开发布是不同证据层。任一较低层通过都不能替代其后的候选或宿主证据。
