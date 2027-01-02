# Isogrammer

英文论文润色、句子改写和中英互译。可在本机使用 Ollama，支持 Word 侧栏、跨应用选区、浏览器扩展和 PDF 阅读。

## 下载 v1.4.7 预发布版

| 平台 | 直接下载 | 打开方式 |
| --- | --- | --- |
| **Mac · Apple 芯片** | [Mac 桌面版 1.4.7（ZIP）](https://github.com/Isoching/isogrammer/releases/download/v1.4.7/Isogrammer-1.4.7-macOS-Apple-Silicon-arm64.zip) | 完整解压，将 Isogrammer.app 拖到“应用程序”。支持系统选区服务和实时浮窗。 |
| **Windows 10/11 · x64** | [Windows 1.4.7（EXE）](https://github.com/Isoching/isogrammer/releases/download/v1.4.7/Isogrammer-1.4.7-Windows-x64.exe) | 退出旧版后双击运行，从系统托盘打开写作助手或设置。 |
| **Mac · Apple 芯片 · 网页版** | [Mac 本地网页版 1.4.7（ZIP）](https://github.com/Isoching/isogrammer/releases/download/v1.4.7/Isogrammer-1.4.7-macOS-arm64-Web.zip) | 解压后双击 `Isogrammer.command` 审阅论文，或双击 `Isogrammer Word.command` 配置 Word。请保持终端开启。 |

[发布说明](https://github.com/Isoching/isogrammer/releases/tag/v1.4.7) · [全部安装包和源码的 SHA-256](https://github.com/Isoching/isogrammer/releases/download/v1.4.7/Isogrammer-1.4.7-SHA256SUMS.txt) · [安装与兼容性](RELEASE.md) · [源码包](https://github.com/Isoching/isogrammer/releases/download/v1.4.7/Isogrammer-1.4.7-source.zip) · [历史版本](https://github.com/Isoching/isogrammer/releases)

Mac 用户任选一个版本。网页版与桌面版共用本机设置，请先退出一个再打开另一个。三个包均自带运行时，Ollama 和模型需另行安装。Windows 包没有发布者签名，Mac 桌面版使用临时签名，两个 Mac 包均无 Developer ID 签名和 Apple 公证。请核对来源和校验值，遵守设备管理策略。如果提示文件已损坏，请停止运行。

### 1.4.7 学术润色与对照试用

- **普通润色**　Windows 右键托盘图标，点「学术润色与版本对比」。Mac 写作助手选「学术论文」。输入英文后点「学术润色」，可指定论文部分、写作风格和原文术语，预览修改后复制净稿。基础规则、术语查询和拼写检查可离线使用，深度润色需要模型。
- **化工写作**　新增化工术语与句式库，支持检索、匹配原文和锁定术语。词库与论文模板只作写作参考。
- **微调对照**　仅供持有指定本机试用权重的用户。桌面助手在「学术论文」下点击「微调对照 · 试用」。Word 里选中正文单句，点「润色 → 微调对照 · 试用」。两处均可核对、采纳和还原。详见[运行条件与操作步骤](DESKTOP.md)。
- **试用边界**　公开下载不含试验权重、底模或推理运行库。无需试验权重也能使用常规功能。对照仅限本机英文单句，不影响默认模型、全文审阅、实时功能或远程连接。改稿请逐条确认科学含义。

### 论文审阅与本地模型

- **Word 全文审阅**支持逐条或批量采纳语言修改。正文未继续编辑时，可还原上次采纳前的文本。支持行内标记的 Word 用红色提示语言问题、紫红色提示需作者核实的问题，其他版本可用侧栏预览和定位。
- **化学与化工审稿模式**提示比较基准、实验条件、统计说明和结论强度等问题。批量采纳会跳过涉及待核实问题的句子。请结合原始数据确认科学判断。
- **本地模型**优先使用 Qwen3 8B，兼容已安装的 Qwen2.5 7B。

### 在 Mac 上使用本地 AI

下面以原生桌面版为例。使用本地网页版请参阅[网页版说明](macos/网页版说明.txt)。

1. 确认使用 Apple 芯片和 [macOS 14 或更新版本](https://docs.ollama.com/macos)。下载上方 Mac 桌面版 ZIP，双击解压，从 Isogrammer-Mac 文件夹将 **Isogrammer.app** 拖入“应用程序”。
2. 打开 Isogrammer。首次未检测到模型时会显示设置。点击“安装官方 Ollama”，也可以直接[下载 Mac 版 Ollama](https://ollama.com/download/mac)。安装后打开 Ollama。
3. 回到助手，点 **重新检测 → 学术润色 → 下载**。Qwen3 8B 约 5.2 GB，能同时处理英文润色和中英翻译。已装好该模型时会自动识别。
4. 看到“本机模型已就绪”，关闭设置。选“学术论文”，输入 `The samples was heated to 25 °C.`，点击“学术润色”。长文请打开“全文润色”。无需 Windows 主机、配对码或 API 密钥。

### Mac 源码启动方式

安装 [Node.js 24 LTS](https://nodejs.org/) 和 [Ollama](https://ollama.com/download/mac)，在仓库的 Code 菜单下载源码 ZIP 并解压。打开终端，在解压后的项目根目录执行

```sh
npm ci --ignore-scripts --omit=dev
node scripts/mac-console.mjs --review
```

这会打开论文审阅页。请保持终端开启，按 Control+C 退出。使用 `--academic` 可直接打开短文写作助手，使用 `--word` 可打开 Word 设置。此启动方式不加载 Mac 系统服务或原生实时浮窗。

### 化学与化工审稿模式

审阅问题参考 [Nature 公开的审稿报告指南](https://www.nature.com/nature/for-referees/how-to-write-a-report)，侧重结论与证据是否匹配、实验是否可复现、统计量与误差棒是否有说明。实现使用本地规则与模型推理，没有用期刊评审报告训练模型，也未经期刊认证。判断仍需作者或同行核实。

在全文页点“试用示例”，或粘贴最多 60,000 字符的英文论文。红色波浪线对应语言改稿，橙色虚线对应需作者核实的内容。点击标记打开意见，点击“定位”或上下箭头跳转。可逐条修改、批量采纳语言改稿或撤销采纳。手动编辑会清空撤销历史。网页关闭前请复制正文保存。使用已配对主机时，模型自动审阅默认关闭。

在 Word 侧栏选择“校对 → 全文 → 学术润色”。开启实时校对后可查看定位和修改建议。支持行内标记的 Word 版本会在正文内标记，其他版本可使用侧栏的“带标记的正文预览”。点击“一键修改”或“采纳语言修改”会写入打开的文档，建议先保存副本并启用修订。详情见[安装与使用说明](RELEASE.md)。

### 在 Windows 上使用

双击上方 EXE，依照首次启动提示[安装 Windows 版 Ollama](https://ollama.com/download/windows) 并下载模型。常用操作见 [Windows 使用说明](DESKTOP.md)。

## 项目与开发

下文的命令行脚本、开发证书与示例文档仅用于源码环境。

Windows 和 macOS 写作助手、PDF 阅读器、Edge 和 Chrome 扩展、Word 学术编辑加载项共用本机 Node.js 服务。1.4 新增跨应用英文润色、当前句改写、按章节审阅和独立全文面板。标准发行包不含 Ollama 和模型，首次启动按需配置。查看[各平台操作和限制](RELEASE.md)及 [Mac 安装说明](macos/安装说明.txt)。

## PDF 划词翻译

双击 [Isogrammer PDF.cmd](Isogrammer%20PDF.cmd)，或在服务运行时直接打开[本机阅读器](https://localhost:3000/pdf)。把文件拖入页面，双击单词或拖选句子即可中英互译。扫描件和图片文字请点 **框选翻译** 后拖框。阅读器不上传或改写 PDF。更多操作见[桌面版使用说明](DESKTOP.md)。

## 先试桌面版

在已配置的 Windows 电脑上，双击 [Isogrammer Desktop.cmd](Isogrammer%20Desktop.cmd)。选中一句话按 **Alt + Q** 中英互译、**Alt + W** 润色、**Alt + R** 改写、**Alt + E** 英文纠错。**Alt + A** 打开独立写作窗口。打开 **设置** 可以调整快捷键、按应用开启划词和实时纠错。桌面窗口关闭后留在托盘，右键托盘图标可暂停或退出。不会自行加入开机启动项。

首次使用、浏览器安装、隐私边界、常见问题和测试方法见 [桌面版使用说明](DESKTOP.md)。只需要桌面助手时无需安装 Word 加载项。

## Word 侧栏

在侧栏右上角的齿轮 **设置 → 界面语言** 可随时切换 **简体中文** 或 **English**。侧栏首次打开时使用简体中文，并记住之后的选择。校对使用的英式或美式英语可在侧栏顶部单独设置。

## 0.5.2 本机更新

Word 只需注册一次本项目的 `manifest.xml`。侧栏使用固定地址 `https://localhost:3000/index.html`。修复翻译、改写、词典和侧栏界面时，可以直接更新这个地址提供的版本。涉及加载项 ID、权限、功能区按钮或入口地址的改动，需要另行更新清单。

1. **首次启用**　从旧版升级到 0.5.2 后，如果 Word 仍开着旧侧栏，关闭再打开一次。在 **设置** 中可以查看当前版本。
2. **试用时**　侧栏可见时每 10 秒向本机请求一次版本号和内容标识。即使版本号不变，新的代码或词库也会触发提示。检查不读取或上传文档，也不会联网下载软件。
3. **发现更新**　先保存需要保留的侧栏草稿，再点顶部的 **更新侧栏**。也可以选 **稍后**，再从 **设置 → 检查更新** 恢复提示。更新会保留 Word 正文和已保存的偏好，尽量回到原标签页。未保存的侧栏输入、预览文字、对话和候选会随刷新清空。

**维护者发布**　在项目目录完成修改并运行 `npm test`。确认没有正在执行的操作后，仅重启本项目的本机服务（`npm start` 或 `node src/server.js`）。Word 使用的 HTTPS 服务在启动时载入前端文件，避免编辑到一半的版本被推送。仅保存工作区文件不会向 Word 发布。重新启动相同内容不会触发提示。HTTP 开发预览可直接读取前端文件变更，后端变更仍需重启预览服务。已打开的旧侧栏在用户确认刷新前，仍可能向新服务请求翻译等功能，维护者应保留接口兼容性。

## 0.5 智能改写

顶部的深度选择同时控制选区润色和「改写」页，侧栏会记住上次选择。无需重新下载模型。

| 深度 | 使用场景 | 工作方式 |
| --- | --- | --- |
| 快速 | 只处理所选文字 | 优先使用本地规则或短文本模型，必要时回退到主模型。 |
| 智能（默认） | 论文日常润色 | 识别重复开头、冗余表达、指代、过强论断等。复杂句或需要上下文的句子交给主模型。对通过检查的候选综合评分，优先显示推荐稿。 |
| 深度 | 关键结果、摘要和段落 | 主模型尝试更多英文候选，对多条通过规则检查的候选再做语义复核与比较。模型偏好和个人偏好都只参与排序。 |

选中整段后可用 **改写 → 段落重构**。智能或深度模式下可点 **查看差异**，在 **继续修改这一版** 输入中文或英文要求，如“请用 The modified membrane 作主语，图号放在句末”。追改会同时使用最初的原文、当前候选和本次要求。点 **返回上一版** 可回看最近五次候选。只有确认后才会写入文档。没有明显改进和候选未通过检查会分别提示。

- **上下文**　智能与深度改写可参考正文的章节标题及选区前后各最多 500 个字符。定位不可靠时只使用选区。使用 OpenAI 时默认关闭邻近正文，须在设置中单独开启。候选与上下文仅缓存在侧栏会话中。应用前会重核原文和使用过的邻近正文。
- **个人偏好**　默认在本机记录用户从不同类型候选中确认的选择，分为局部润色、精简和重组。偏好记录只保留三类计数，达到阈值会降低旧记录的权重。设置里可查看、停用或清除。关闭后暂停记录和使用，原有计数保留至清除。
- **科学核对**　选区改写和逐句审阅增加了常见样品与数值归属、增减方向、比较基准、因果与论断强度核对，翻译也检查部分中英关系。语料库在选区改写中只提示原文出现的专业术语。复杂嵌套比较、隐含因果关系和研究结论仍需作者复核。

## 0.5.1 划词即译与中英互译

1. 打开 Isogrammer，在 Word 选中词、句子或段落。侧栏上方会自动出现 **选区工具**。悬停、点击或用键盘聚焦 **润色**，即可选择 **更口语化**、**更学术** 或 **更简洁**。支持的 Word 版本也可通过正文右键菜单中的 **Isogrammer Selection Tools** 打开侧栏。 [Microsoft Word 右键菜单文档](https://learn.microsoft.com/en-us/javascript/api/manifest/officemenu)
2. 候选卡显示改后文字和修改原因。点击 **确认修改（Confirm change）** 可替换原选区，也可以点击 **复制**。**改写** 页还有扩写、换句式和其他语气，可设置 **更多候选** 返回 3、4 或 5 条。选区变化后，旧候选无法应用到新的选区。
3. **划词即译** 默认开启。选中英文会显示简体中文译文，选中中文会显示英文译文。取消勾选后可手动点击翻译，侧栏会记住开关。**改写 → 编辑工具** 可手动指定中英方向。选区工具每次最多处理 4,000 字符。翻译只显示建议，确认后才替换原文。
4. 点击侧栏上方的 **UK** 或 **US**，即可切换并保存校对、改写及英译输出所用的英语。切换写作偏好后，已有文字可通过 **Review** 的拼写建议逐条确认。

选区改写和词典外翻译可使用 Ollama 或 OpenAI。Windows 便携版 Ollama 可放在 `%LOCALAPPDATA%\Isogrammer\ollama\bin`，模型放在对应的 `models` 目录。已配置 `OLLAMA_MODEL` 时，验收脚本会启动这个本机模型服务。 [Ollama Windows 文档](https://docs.ollama.com/windows) · [Qwen2.5 模型](https://ollama.com/library/qwen2.5)

翻译独立于快速、智能、深度改写。**写作 → 中英互译** 也会自动判断方向。模型翻译只使用待译文字和英式或美式英语设置，不附带周围正文、写作风格或个人词库。

- **离线词典**　内置 800 多个中英词条，覆盖化学、化工、膜分离和常用表达。选区变化后约 90 毫秒开始查词，同一侧栏会话还能复用最近 128 条成功的选区模型译文。切换选区会取消过期请求。
- **本机模型**　词典未命中时，选区稳定约 200 毫秒后启动本地翻译。短语和简单句优先使用 `OLLAMA_TRANSLATION_MODEL`，未指定时使用 `OLLAMA_FAST_MODEL`。可设置 `OLLAMA_TRANSLATION_MODEL=qwen3:1.7b`。遇到否定、复杂比较、多组数据或长句，会使用 `OLLAMA_MODEL` 并单独复核语义。上述时间是触发等待时间，实际耗时受 Word 事件、模型加载和硬件影响。 [Ollama Qwen3 模型库](https://ollama.com/library/qwen3)
- **云端模型**　选择 OpenAI 时，自动翻译只查询本机词典和已有缓存。向云端提交翻译需要手动点击。

模型翻译会参考命中的术语，并检查明显漏译、无效占位符、否定、数值、单位、化学式、引文和部分实验条件。词典区分吸附与吸收、渗透系数与渗透率。快速模型未通过检查时会重试并回退到主模型。仍无法核对时会提示重新选取文字。孤立词语可能有多种含义，遇到歧义可改选完整句子。

## 化学与化工论文审阅

1. 在 Word 打开 **Isogrammer → Review**。默认范围是 **Document**。侧栏会读取 Word 可编辑的正文、表格、页眉页脚、脚注和尾注，并自动按句审阅。**Live local review** 会先显示本地规则建议。配置 Ollama 时，**Review every sentence automatically** 默认为开启，模型分批审阅并显示进度。兼容模式或其他 Word 环境可能只开放正文，侧栏会提示。
2. 建议按原文顺序显示为 **Sentence 1、Sentence 2…**。卡片显示改后全文、所选改法的原因和可展开的增删对比。点击 **Locate** 或前后箭头可定位整句。点 **一键修改（Apply change）** 才会修改该句。可用 **Dismiss** 跳过，也可用 Word 撤销。建议中的原文会在确认前重新校验。整句替换可能改变句内的混合排版。 [Word 范围 API](https://learn.microsoft.com/javascript/api/word/word.range?view=office-js)
3. 开启 **Underline suggestions in Word** 后，支持原生批注的 Word 会用临时彩色下划线标记正文。可以从侧栏确认，也可以在 Word 原生弹窗中明确选用一条改法。页眉页脚和注释区从卡片定位。本版在支持 WordApi 1.7 的 Word 中尝试行内标记，在支持 1.8 时启用弹窗操作。具体功能取决于 Word 版本和 Microsoft 365 订阅。浏览器和其他 Word 环境可用 **Annotated text preview**。 [Microsoft Word 批注文档](https://learn.microsoft.com/en-us/office/dev/add-ins/word/annotations)
4. 对常用稿件勾选 **Open with this Word document**，再保存并关闭文档。下次打开这份文档时，Word 可自动打开加载项，随后开始审阅。本地服务需要保持运行。新文档与尚未标记的稿件首次从功能区打开。 [Microsoft 自动打开文档侧边栏的说明](https://learn.microsoft.com/en-us/office/dev/add-ins/develop/automatically-open-a-task-pane-with-a-document?product=word)

**Academic language library** 收录 120 篇 DOI 去重的研究文献，每组 24 篇，覆盖 **Nature Portfolio、Energy & Environmental Science、Joule、Science 系列和 AIChE Journal**。资料涵盖膜分离、反应与传递过程、电化学、流程设计、数学建模及技术经济分析。90 篇依据标题和可取得的摘要，30 篇依据标题。库中保存 DOI、题名、期刊、年份、主题和匹配术语。术语说明和句式示例都是另写的，可点 DOI 查看来源。 [Crossref REST API](https://www.crossref.org/documentation/retrieve-metadata/rest-api/) · [Nature Chemical Engineering 示例](https://doi.org/10.1038/s44286-026-00392-1) · [AIChE Journal 示例](https://doi.org/10.1002/aic.17232)

在支持 WordApi 1.4 的 Word 中，**校对 → 将应用的修改保留为 Word 修订** 会将侧栏确认的校对和选区编辑保留为修订。Word 原有的修订模式会在修改后恢复。**校对 → 全文一致性** 可检查缩写、拼写和常见量的单位，并定位相关原文。**引用 → 投稿预检** 可在本机核对常见的方括号数字引文和作者–年份引文、可识别的参考文献列表、重复 DOI，以及当前文档图、表和示意图的标题编号。

**校对 → 时态一致性** 会在全文校对时显示错误和提醒数，也可点 **检查全文时态** 单独运行。对与明确时间表达冲突的动词显示 **时态错误**。对同一组实验操作中可能不一致的时态显示 **时态提醒**。卡片会显示原句、修改原因和可确认的动词改法。检查在本地运行，覆盖常见英文科研动词、时间表达和语境线索。

论文索引在 [`data/research-articles.json`](data/research-articles.json)，用法说明在 [`data/research-language.json`](data/research-language.json)，首批手工条目在 [`data/academic-corpus.json`](data/academic-corpus.json)。启动时导入本机 `.data/academic.sqlite`。用 `npm run refresh:research` 可按脚本中的主题、期刊和日期范围重新抓取。**Cite → Find papers for selected text** 会按选中文字匹配语料库，是否能支撑原文论断仍需核查。

### 本地规则与模型增强

- 实时规则审阅在本机运行，无需 API 密钥。它覆盖词语搭配、常见冗余、特定句式和缩写首用展开。对任意段落的改述或语义扩写，使用 **Model review**。
- 如需本机模型，启动 Ollama，在 `.env` 中将 `OLLAMA_MODEL` 设置为已下载的本地模型名，并重启 Isogrammer。长稿会分批处理，建议会随着进度陆续出现。关闭 **Review every sentence automatically** 可只保留实时规则，之后仍可手动点 **Model review**。 [Ollama 本地模式](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features) · [Ollama 结构化输出](https://docs.ollama.com/capabilities/structured-outputs)
- 配置 OpenAI 后也可手动启动模型审阅，会发送选择的文稿文字。模型建议会核对数值、常见单位和化学式、引用编号、重要术语和不确定性措辞。改述保留原意及归属，扩写只展开已经明确的内容。科学判断仍由作者确认。

## 在 Mac 上安装

**远程 Word 1.2**　Mac Word 使用 Windows 模型请安装 [Mac 1.4.7 安装说明](RELEASE.md)。在 Mac 的助手设置中点 **连接 Windows**，使用 Windows 上 **Mac Word 1.2** 窗口的配对码。详见 [Mac Word 配置步骤](REMOTE.md)。无需 Mac 本机模型。

**远程试用**　如果 Windows 已安装模型，在 Windows 运行 [Isogrammer Remote.cmd](Isogrammer%20Remote.cmd)，按窗口提示登录，在 Mac 浏览器打开显示的私有链接并配对。Mac 无需安装本地模型或应用。请求经过微软私有开发隧道，适合非敏感内容。查看[远程使用说明](REMOTE.md)。

**打包版**　将 `Isogrammer-1.4.7-macOS-Apple-Silicon-arm64.zip` 传到 Mac 后双击解压，把 `Isogrammer.app` 拖入“应用程序”并打开。适用于 macOS 13.5 起的 Apple 芯片 Mac。写作面板在默认浏览器中打开，服务由程序坞里的应用管理。双击应用即可使用离线词典、基础纠错和 PDF 阅读。该包尚无 Apple 开发者 ID 签名或公证，浏览器首次下载可能触发安全提示。请参阅[随包说明](macos/安装说明.txt)和 [Apple 的首次打开说明](https://support.apple.com/zh-cn/102445)。

**完整翻译及写作**　在 macOS 14 或更高版本上安装并打开 [Ollama](https://ollama.com/download/mac)，于助手中点击 **设置 → 重新检测 → 快速翻译**。可选的主模型用于长句及学术改写。Word 和浏览器扩展的本机证书设置见随包说明。无需在目标 Mac 上安装开发工具。

### 从源码安装 Word 版

1. 安装 Node.js 24 或更新版本，更新到当前版本的 Mac Word，并至少启动过一次。
2. 在终端进入项目文件夹，运行安装脚本。macOS 可能要求授权信任本机开发证书。

   ```sh
   sh scripts/install-mac.sh
   npm start
   ```

3. 保持 `npm start` 运行。完全退出并重新打开 Word，在文档里选择 **主页 → 加载项 → Isogrammer**。加载项也声明了主页功能区的 **Isogrammer** 按钮。
4. 以示例 `As shown in Fig. S1, methanol rejection increased under the tested conditions.` 验证 **Review → Sentence rewrite**，再试用 **Locate** 和 **Confirm change**。在 **Cite** 可搜索论文 DOI 或手工录入来源。

脚本会把 [manifest.xml](manifest.xml) 放入 `~/Library/Containers/com.microsoft.Word/Data/Documents/wef/Isogrammer.xml`。启动服务后可先在浏览器打开 `https://localhost:3000/help.html` 检查证书是否受信任。组织管理的 Word 需要允许旁加载。Word 需支持 `WordApi 1.3`，插入原生脚注还需 `WordApi 1.5`。 [Microsoft 的 Mac 安装说明](https://learn.microsoft.com/en-us/office/dev/add-ins/testing/sideload-an-office-add-in-on-mac) · [Word API 版本表](https://learn.microsoft.com/en-us/office/dev/add-ins/reference/requirement-sets/word-api-requirement-sets)

### 浏览器预览

```sh
npm ci
npm run preview
```

打开 `http://localhost:3001`。**Preview document** 提供模拟文档，可以测试建议、引用插入和本地来源比较。验证清单用 `npm run validate:manifest`，运行回归测试用 `npm test`。

## 在 Windows Word 验收

准备 Node.js 24 或更新版本。在 PowerShell 里进入项目目录，一次性安装项目依赖和当前用户的 localhost 开发证书。Windows 如果显示证书提示，核对名称为 **Developer CA for Microsoft Office Add-ins** 后自行确认。

```powershell
npm ci
npm run certs
.\scripts\open-windows.ps1
```

脚本仅注册本项目的 Word 开发加载项，启动本机后台服务。若本地有验收样稿会自动打开，其他用户请新建空白文档。用便携版 Node 时，可传入 `-NodePath`。服务已运行时，可以直接打开同一份样稿。若侧边栏没出现，在 Word 的 **主页 → Isogrammer** 中打开它。 [Microsoft Office 开发加载工具](https://github.com/OfficeDev/Office-Addin-Scripts)

从 0.5.2 起，可在侧栏内检查并应用本机更新。在样稿的 **Review** 保持 **Underline suggestions in Word** 勾选，试用 **Sentence rewrite**、**Terminology** 或 **Expand**。点击正文的下划线可定位侧栏中的完整建议，也可从 Word 弹窗选择其支持的改法。在侧栏点 **确认修改（Confirm change）** 可应用当前候选。用 Word 的 **Ctrl+Z** 撤销。样稿包含 `Fig. S1`、`15 GPU at 30 °C` 和 `Table S12`，可检查改动是否保留了引用、数值与单位。验收无需配置云端服务。

## 功能与服务配置

| 功能 | 使用方式 |
| --- | --- |
| **Review** | 全文或选中文本检查。英式、美式拼写，常见语法和标点，简洁性、长句、包容性用词，阅读时间和字词统计。支持定位、逐条应用、忽略和个人词典。打开侧边栏可实时运行本地检查。可选 LanguageTool 扩展语法规则，OpenAI 提供语气分析和个性化编辑。 |
| **Rewrite** | 选中文本，或把光标放进一句话。选择自然英文、精简、学术、专业等方向，预览后替换。支持在设置里指定语气、受众、词汇和风格要求。 |
| **Compose** | 草稿、续写、摘要、大纲、头脑风暴、翻译、邮件、简历要点、结构反馈、评分标准反馈、读者反馈和待补证据提示。默认每月可成功生成 2,000 次，以 UTC 月份计，重启后用量保留。校对和改写不使用生成额度。还可保存常用文本片段并在 Word 中插入。 |
| **Cite** | Crossref DOI 或标题查找，或手工录入网页、图书、文章等。支持 APA 7、MLA 9、Chicago 18 作者–日期和 Chicago 18 脚注–书目。可填页码，插入排版后的引用和参考文献。来源列表随 Word 文档保存。 |
| **Originality** | 本地对比粘贴或上传的纯文本来源，报告连续至少八个相同词的段落。配置 Copyleaks 后可查公开网页重合及 AI 文本，还可在网页扫描时请求交叉核对正文引文和参考文献。活动记录可导出，涵盖通过本插件应用的修改。 |

### AI 写作和检查

```sh
cp .env.example .env
```

- 在 `.env` 填入 `OPENAI_API_KEY` 来启用 AI 写作、改写与 AI 审阅。`OPENAI_MODEL` 默认为 `gpt-5-mini`。`GENERATION_LIMIT` 可调整本地生成额度，独立于供应商的 API 配额和费用。 [OpenAI Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create)
- 填入 `COPYLEAKS_EMAIL` 和 `COPYLEAKS_API_KEY` 启用 AI 文本检测。至少选取 255 字符。报告给出供应商标记的词数比例，可能出现误判。 [Copyleaks AI 文本检测](https://docs.copyleaks.com/reference/actions/writer-detector/check/)
- 公开网页相似度扫描需要额外填写 `COPYLEAKS_WEBHOOK_ORIGIN`，例如 `https://hooks.example.org`。令该域名的 HTTPS 代理只将 `/hooks/copyleaks/*` 转发到运行插件的机器上的 `http://127.0.0.1:3002`，保留路径和 `X-Isogrammer-Hook` 请求头。Word 使用的端口 `3000` 是本机服务。网页扫描在完成后显示相似度、匹配来源和摘要。`COPYLEAKS_SANDBOX=true` 用于模拟结果，界面会标明样本。 [Copyleaks 查重流程](https://docs.copyleaks.com/guides/authenticity/detect-plagiarism-text/)
- 如需更多本地语法规则，启动自管的 LanguageTool 并配置 `LANGUAGETOOL_CHECK_URL=http://127.0.0.1:8081/v2/check`。手动检查会调用它，实时检查仍使用本地字典与内置规则。 [LanguageTool HTTP 服务](https://dev.languagetool.org/http-server.html)

修改 `.env` 后重启服务。密钥仅由本地服务读取。AI 写作会把所选上下文及写作偏好发送到 OpenAI，云端原创性检查把所选正文发送到 Copyleaks，查询参考文献只把 DOI 或检索词发送到 Crossref。相似度报告及用量存放在本机 `.data/`。Copyleaks 提交配置关闭共享索引。 [Crossref REST API](https://www.crossref.org/documentation/retrieve-metadata/rest-api/)

已经配置本机受信任的 `localhost` 证书时，可以用 `ISOGRAMMER_TLS_CERT` 和 `ISOGRAMMER_TLS_KEY` 指定 PEM 文件路径。

## 范围与验证

- 当前交付是单用户的 Word 加载项。跨应用写作、团队协作和组织管理、Word 原生输入来源追踪，以及带自动更新字段的引用管理，属于后续产品范围。网页查重覆盖取决于所连接的供应商。 [Grammarly 功能与套餐](https://www.grammarly.com/plans)
- 全文审阅按批次完成，处理未完成时会显示已审句数。选区 AI 审阅和生成上下文最长 16,000 字符，选区改写及翻译每次最多 4,000 字符。图片文字、绘图内文字和批注内容不在全文审阅范围。引用生成基于 CSL 样式。Word 修改前会校验分析时的文本，防止编辑后应用过期建议。
- 建议的 Mac 验收流程包括功能区开启、整篇与选区校对、重复短语定位、改写后的撤销、各引用样式及原生脚注。云服务还需使用自己的凭据与回调验收。当前开发环境为 Windows，Mac Word 宿主行为需要在目标设备确认。

### Grammarly 个人写作功能对照

| 官方流程 | Isogrammer 中的使用方式 |
| --- | --- |
| 正文标记、审阅列表、接受和忽略 | Word 原生下划线与建议弹窗，侧栏有词级差异、前后导航、定位、逐条应用和忽略。 |
| 拼写、语法、流畅度、语气和用词 | 本地词典、可选 LanguageTool、专业术语规则和模型审阅。写作偏好可按组筛选建议，跳过直接引语，添加个人词典及常用措辞规则。 |
| 改写、写作、翻译、问答和读者反馈 | 选区改写、学术模式、生成工具、连续问答、受众反馈和按评分标准审阅。可以用本地 Ollama 或显式配置 OpenAI。 |
| 引用与来源查找 | DOI 和标题查找、按当前选区匹配学术库、手工来源、APA、MLA、Chicago 和参考文献列表。匹配按主题排序。 |
| 片段、原创性和写作活动 | 本地常用片段、文档活动、纯文本相似度比对，可选 Copyleaks 网页相似度及 AI 检测。 |

对照资料覆盖 Grammarly 的桌面操作、编辑器、AI 工具和引用流程。跨应用悬浮层、完整的逐字作者来源追踪、跨设备同步和组织管理仍属于产品差异。 [Grammarly 桌面手册](https://support.grammarly.com/hc/en-us/articles/4412816078349-Grammarly-for-Windows-and-Grammarly-for-Mac-user-guide) · [Grammarly 编辑器手册](https://support.grammarly.com/hc/en-us/articles/360003474732-Grammarly-Editor-user-guide) · [Grammarly 写作工具](https://support.grammarly.com/hc/en-us/articles/38552281546765-Docs-Grammarly-s-new-AI-writing-surface) · [Grammarly 引用助手](https://support.grammarly.com/hc/en-us/articles/38552451211533-Citation-Finder-user-guide) · [Grammarly 原创性指南](https://support.grammarly.com/hc/en-us/articles/115000091452-Plagiarism-Checker-user-guide)

## 引用样式来源

`src/csl/` 收录 Citation Style Language 项目的 APA、MLA、Chicago 样式及 en-US 区域设置，保留了上游的作者及许可证声明。样式固定在 `8882d4481f611cf214a6113eb623b2800643063e`，区域设置固定在 `e7f0c05a62d85819d669361e418ca6af617bf9db`。 [CSL 样式库](https://github.com/citation-style-language/styles) · [CSL 区域设置](https://github.com/citation-style-language/locales)
