# 第三方组件与许可证

FallKeys 本体是 MIT（见 `package.json`）。这份文件列出它**用到、打包、或推荐用户安装**的第三方东西，
以及各自带来的义务。**准备分发之前请通读一遍。**

---

## 1. 识谱工具与应用依赖

### Audiveris（识谱引擎）— AGPL-3.0

- 用途：把五线谱图片/PDF 识别成 MusicXML。
- 来源：<https://github.com/Audiveris/audiveris>
- 本源码包和默认构建均不附带识谱引擎。用户可在本机另行安装。
- **它是独立的第三方程序，以 AGPL-3.0 授权，代码没有并入本项目源码。**
  FallKeys 只把它当外部命令启动、读它输出的文件。

> **再分发注意**：AGPL-3.0 对「随附分发」有源码可得性等要求。
> 如果你要公开发布**内置了 Audiveris 的安装包**，请先自行确认合规
> （例如同时提供 Audiveris 的源码获取方式，或改为让用户自行安装引擎）。
> 细节见 [docs/SHEET-IMPORT.md](docs/SHEET-IMPORT.md)。

### JavaScript 依赖 — MIT

这些会被构建进应用代码里，均为 MIT 许可：

| 组件 | 用途 |
| --- | --- |
| Electron | 桌面运行时 |
| React / React DOM | 界面 |
| @tonejs/midi | MIDI 解析与写出 |
| soundfont2 | SoundFont2 音源解析 |

---

## 2. 不随包分发，但文档里推荐

### YDP Grand Piano（采样音源）— CC-BY 3.0

- 用途：真实钢琴采样的音源，比内置合成器好听得多。
- 来源：<https://freepats.zenvoid.org/Piano/acoustic-grand-piano.html>
- **FallKeys 不附带任何音源**，用户自己下载后在「设置 → 音源」里导入。
  所以**本项目的产物里不含这份采样**。

如果用户（或你）要分发**带这个音源的版本**，CC-BY 3.0 要求保留署名，原文如下：

> Grand piano soundfont built from the **Zenph Studios Yamaha Disklavier Pro** piano
> multisamples for OLPC. Performed and recorded for OLPC by Dr. Mikhail Krishtal and his
> team at Zenph Studios. Included in the OLPC sound sample library
> (Dr. Richard Boulanger / cSounds.com). SoundFont produced by roberto@zenvoid.org for the
> FreePats project and published under a **Creative Commons Attribution 3.0** license.
> <http://creativecommons.org/licenses/by/3.0/>

应用里「设置 → 音源 → 音源版权署名」也写了同一段，方便用户一并保留。

### Salamander Grand Piano — CC-BY 3.0

另一份常被推荐的免费钢琴音源（Yamaha C5），同样 CC-BY 3.0，署名要求类似。
体积大得多（下载 310 MB，解压后上 GB），加载会很吃内存。

---

## 3. 开发时用到（不随产物分发）

`npm run dev` / `npm test` 用到的工具链：electron-vite、Vite、TypeScript、Vitest、
electron-builder 等，均为 MIT 或 Apache-2.0，只在本机开发时使用。
