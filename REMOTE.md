# 从 Mac 浏览器连接 Windows 上的 Isogrammer

微调对照仅在本机运行。若已配对远程主机，请先断开连接再使用对照。远程常规润色仍沿用原模型。

Windows 保留 Ollama 和模型。两台电脑可以在不同网络上。远程网页只需浏览器，Word 内直接操作需要再装一次 Mac 连接版，无需在 Mac 上下载 Ollama 或模型。

## Mac Word 连接版 1.2

1. 保持标题含 **Mac Word 1.2** 的 Windows 窗口打开。下一次启动请双击 **Isogrammer Remote.cmd**。同一账号只保留一个 1.2 连接窗口。旧版 1.1 仅提供网页写作和 PDF。
2. 在 Mac 浏览器打开这个窗口的 HTTPS 网址，登录同一 Microsoft 账号并输入窗口展示的配对码。如果主机的 dist 目录有本版安装包，选择 **Mac Word 插件** 即可下载。也可以从 [GitHub 发布页](https://github.com/Isoching/isogrammer/releases/tag/v1.4.7) 下载 Apple 芯片 Mac 桌面版。如果旧版在主机在线时仍提示重启 Windows 远程窗口，请更新 Mac 端并确认助手左下角显示 1.4.7。
3. 在 Mac 上解压，如果已运行旧版请先退出。将 Isogrammer.app 拖到“应用程序”，打开 **设置 → 远程使用 Windows 模型**，输入同一个配对码，点击 **连接 Windows**。首次使用从微软官网下载并核验签名的 Dev Tunnels 客户端。登录与 Windows 一致的账号，等待“已连接 Windows”。传输经过微软开发隧道，适用于个人测试，请勿输入敏感内容。
4. 已经配置过 Word 的用户可以重开侧栏。首次使用时先打开一次 Word 并按 ⌘ Q 退出。在助手 **设置 → Word 侧栏和浏览器扩展** 点 **配置 Word 并打开本机证书**。按[随包说明](macos/安装说明.txt)核对指纹，只对匹配的 localhost 证书设置信任 SSL。打开 Word 的 **主页 → 加载项 → Isogrammer**。机构电脑需允许载入该插件。
5. 侧栏显示“已连接 Windows 主机”后，选中英文句子点击 **翻译** 或 **润色**。如需自动翻译，请勾选 **划词即译**。开启实时校对或运行全文审阅会把正文传送至 Windows。选区、改写上下文、写作指令及引用请求会在启用的功能中传送。检索 DOI 需要访问 Crossref。此版本不提供远程 Copyleaks 在线查重或 AI 检测。
6. 保持两端助手运行。断开后重新配对并重新打开侧栏。配对前已打开的文档页面不会自动开始远程传输。连接凭据仅留在应用内存中，微软客户端自行管理登录状态。无需把网址写入 Word 清单或公开 3000、11434 端口。

## 开始使用

1. 在 Windows 双击项目根目录的 **Isogrammer Remote.cmd**。窗口会检查模型和助手服务。请让电脑保持开机、联网且不休眠。
2. 阅读窗口里的数据转发说明。决定启用时输入 **Y** 并按回车，按提示使用 Microsoft 账号登录。不要把密码或验证码发给任何人。输入其他内容会退出。
3. Windows 显示本次的私有网页地址和 12 位配对码。请使用带端口数字的 HTTPS 网址，形如 `https://…-54321.…devtunnels.ms/`。请勿使用 inspect 调试网址或发送配对码给他人。
4. 在 Mac 浏览器打开该地址。若微软提示确认访问，请先核对网址，登录与 Windows 相同的账号，再在 Isogrammer 页面输入配对码。无需安装 Mac 版 Isogrammer、Ollama、模型或本机证书。
5. 输入 `We measured the flux at 25 °C.`，按 **⌘ + 回车** 测试整句翻译。可选学术、邮件、聊天等场景进行润色、纠错、起草和续写。点击 **学术工作区** 可在“预览文档”中粘贴文本进行校对、改写和引用。浏览器版不会读取其他应用的选区。
6. 点 **PDF 划词翻译**，在 Mac 本地选择 PDF。双击单词或拖选句子即可翻译。扫描件点击 **框选翻译**。原始 PDF、密码和框选图像留在 Mac 浏览器，词典未命中时识别出的文字才会送往 Windows。

## 退出和重新连接

- 点击 **断开连接** 会注销此浏览器会话。已打开的标签页可能仍显示译文，使用完请关闭。会话最长 12 小时，重新配对时使用当前 Windows 窗口的配对码。
- 在 Windows 启动窗口按 **Ctrl + C** 完全停止本次远程服务。再次启动时，使用新显示的网址和配对码。无需关闭原有 Word 或桌面助手。
- 出现机构策略限制时请停止，咨询管理员。请勿设置匿名访问、转发 11434 端口或将本机助手的 3000 端口直接对外开放。
- 如果无法连接，确认 Windows 未休眠、窗口仍在、Mac 登录账号一致。配对连续失败 6 次后需等待一分钟。长句首次运行时可能需要等待 Windows 加载模型。

## 数据和运行条件

微软私有开发隧道默认要求创建者账号登录。网页请求、选中文字和处理结果经微软中转。微软在服务入口处理 TLS，模型在 Windows 上运行。请遵守所在机构的数据政策，避免输入敏感内容。此功能使用开发预览服务，适合个人临时试用，链接可能变化。参阅[微软安全说明](https://learn.microsoft.com/en-us/azure/developer/dev-tunnels/security)和[服务适用范围](https://learn.microsoft.com/en-us/azure/developer/dev-tunnels/overview)。

Windows 启动器使用项目内的 `.data/remote-tools/devtunnel.exe`。这台电脑已准备好工具。若在另一台 Windows 上部署，请按[微软客户端下载说明](https://learn.microsoft.com/en-us/azure/developer/dev-tunnels/get-started)下载官方 x64 客户端并放到该路径。启动器检查微软签名，使用临时隧道和单独的网页端口。可运行 `.\scripts\start-remote.ps1 -CheckOnly` 验证本机依赖，这个参数不会登录或启动隧道。
