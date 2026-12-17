# 让 AI 编程助手帮你构建 FallKeys

不想自己装 Node / 敲命令的话，把本仓库的 GitHub 链接交给 AI 编程助手，并把下面这段提示词一起发给它即可。
它会在**你这台电脑上**安装依赖、构建并打包 FallKeys；识谱引擎和采样音源是可选的，不在仓库里，
提示词里也说明了怎么按需安装/配置它们。

> 安全提醒：交给 AI 助手构建意味着允许它在这台电脑上执行命令、安装依赖。请只把仓库链接交给你
> 信任的工具，并在它开始改动系统软件（Node、Java、Python 等）前看一眼它要做什么。

---

## 可直接粘贴的提示词

```text
这是 FallKeys 的源码仓库：<在这里贴 GitHub 链接>。
请阅读仓库里的 README.md、docs/BUILD-WITH-AI.md 和 THIRD-PARTY.md，然后帮我在本机构建一个可以直接运行的
FallKeys 桌面应用。

要求：
1. 先确认操作系统、CPU 架构和 Node.js 版本。项目要求 Node.js 20.19+ 或 22.12+；如果没有合适的 Node，
   先告诉我你准备安装哪个版本、用什么方式安装，再继续。
2. 在仓库目录里执行 `npm ci`（不要省略 devDependencies）。如果 npm install 卡在下载 Electron 上，按 README §1.4
   设置镜像后重试。不要跳过 typecheck / test 直接打包。
3. 依次运行并确认成功：
   - `npm run typecheck`
   - `npm test`
   - `npm run build`
   如果失败，先修复环境或依赖问题再继续；不要把报错藏在后面。
4. 按我的系统运行对应的打包命令：
   - Windows：`npm run dist:win`
   - macOS：`npm run dist:mac`
   确认打包命令成功，核对 `release/` 中新生成的文件和架构。macOS 启动开发版时如有 ELECTRON_RUN_AS_NODE，先取消该环境变量。告诉我最终哪个文件可以直接运行/安装，以及 Windows SmartScreen 或 macOS
   Gatekeeper 的“未签名应用”打开方式（README §3 有说明）。
5. 识谱引擎和音源**不在仓库里**：
   - 如需要图片/PDF 识谱：帮我安装 Audiveris（使用 README §2.1 的官方发行版，优先自带运行时的版本）或
     `pip install oemer`，然后在 FallKeys 的 工具栏 →「识谱」里填好路径（或确保它在 PATH 中）。
     Audiveris 是 AGPL-3.0：不要把它打进公开分发的安装包，除非我明确表示理解并接受 AGPL 要求；
     只在本机安装使用是可以的。不要修改项目源码来实现这一点。
   - 如需要采样音源：按 README §8 下载并导入，不要把音源文件放进仓库或安装包。
6. 不要改动项目源码（除非构建过程中遇到明确的平台兼容问题；改了请告诉我改了什么）。
   不要执行 `git push`，不要上传或发布到任何地方。完成后请报告：
   - 构建产物路径；
   - 哪些可选组件（音源 / 识谱引擎）还没安装、如何安装；
   - 任何你无法自动完成、需要我手动处理的步骤。
```

如果仓库已经是本机的一个文件夹，第 1 步可以直接从本机路径开始，把 `<在这里贴 GitHub 链接>` 那一行换成
“源码在本机 `<路径>`”。

---

## 构建脚本速查（写进提示词之外，AI 助手也可直接看）

| 目标 | 命令 |
| --- | --- |
| 安装依赖 | `npm ci`（或 `npm install`） |
| 类型检查 | `npm run typecheck` |
| 单元测试 | `npm test` |
| 只构建 | `npm run build` |
| Windows 安装包 + 绿色版 | `npm run dist:win` |
| macOS arm64/x64 的 dmg + zip | `npm run dist:mac` |
| 调试用目录版 | `npm run dist:dir` |

- 需要 Node.js 20.19+ 或 22.12+；`npm install` 需要可访问 npm 与 Electron 下载源（国内网络见 README §1.4）。
- 打包产物在 `release/`，签名配置为 `identity: null`（未签名）；应用首次打开的方式见 README §3。
- 识谱引擎和 SoundFont 的安装方法见 README §2.1、§8、§9.2。
