<p align="center">
  <img src="src/assets/m3u8-icon.png" width="96" height="96" alt="M3U8 Downloader Icon" />
</p>

<h1 align="center">M3U8 Downloader</h1>

<p align="center">
  基于 <strong>Tauri v2 (Rust + React + TypeScript)</strong> 构建的跨平台 M3U8 (HLS) 桌面下载客户端，专注于自定义请求头、AES-128 解密与简约现代桌面体验。
</p>

## 核心功能

- **一等公民级自定义请求头**
  - 可视化 Key-Value 编辑器，支持单条启用/禁用、单行快捷添加（`Referer` / `Origin` / `Cookie` / `UA` / `Auth`）。
  - 支持多行 `Name: Value` 文本或 JSON 对象批量导入（合并 / 覆盖）。
  - 支持 **独立密钥请求头**（仅在拉取 `#EXT-X-KEY` 时追加或覆盖主请求头）。
  - 支持 **从 cURL 命令一键导入**：粘贴 `Copy as cURL (bash)` 即可自动提取 URL 与全部请求头。
  - **请求头预设管理**：新建、编辑、保存常用防盗链与鉴权模板，在新建下载时一键套用（预置「通用防盗链」「鉴权接口」模板）。
- **完整 HLS 协议与高并发引擎（Rust）**
  - Master 播放列表解析与多清晰度选择，安全解析引号内含逗号的属性。
  - 独立音轨（`#EXT-X-MEDIA TYPE=AUDIO`）自动下载并通过 FFmpeg 无损混流。
  - `AES-128-CBC` 分片解密（显式 IV、序列号隐式 IV、密钥轮换、`data:` URI 密钥）。
  - `#EXT-X-BYTERANGE` 字节范围请求与 `#EXT-X-MAP` (fMP4) 初始化分片。
  - `tokio` + `reqwest` 异步并发、指数退避重试、原子写入与断点续传。
  - 自动探测 `PATH` 与 Homebrew 常见路径（`/opt/homebrew/bin/ffmpeg`、`/usr/local/bin/ffmpeg`）的 FFmpeg。
- **跨平台现代桌面 UI（遵循 [DESIGN.md](DESIGN.md)）**
  - 无边框三栏居中标题栏：macOS 使用 `TitleBarStyle::Overlay` 并精确配置 `trafficLightPosition: { x: 16, y: 24 }` 与 `44px` Header 中心线对齐；Windows / Linux 采用无边框自定义窗口并配备原生风格最小化/最大化/关闭控件。
  - `#FAFAFA` 纯中性浅色与锌灰深色双主题、全局隐藏滚动条、统一 `16px / 14px / 13px / 12px` 桌面端字号体系（参考 Apple macOS HIG 与 Linear Desktop）。
  - 三视图应用化架构（`下载` / `请求头预设` / `设置`），内置历史任务持久化、滑动分段指示块、动画开关、Toast 通知与活跃下载进度流光。

## 环境要求

- Node.js >= 18 & npm
- Rust toolchain (`rustc` / `cargo`，建议 1.91+；当前 `Cargo.lock` 已固定 `cargo-platform@0.3.3` 兼容 `rustc 1.95.0`)
- FFmpeg（推荐，用于 TS 无损封装 MP4 及独立音轨混流；未安装时自动回退为 TS 拼接）

## 开发与打包

```bash
# 1. 安装前端依赖
npm install

# 2. 启动桌面客户端开发模式
npm run tauri dev

# 3. 打包生产安装程序（macOS .dmg / .app、Windows .msi / .exe）
npm run tauri build
```

## 工程化检查与测试

```bash
# 一键运行前端类型检查、构建、Rust 格式检查与 Clippy 静态检查
npm run check

# 自动格式化 Rust 代码
npm run fmt:rust

# 运行 Rust 单元测试与端到端 HTTP + FFmpeg 集成测试
npm run test:rust
```

## CI / Release

- `.github/workflows/ci.yml`：在 `push` (`main`) 与 `pull_request` 时自动执行前端 `typecheck` / `build` 与 Rust `fmt --check` / `clippy -D warnings` / `test`。
- `.github/workflows/release.yml`：推送 `v*` 标签或手动触发时自动构建并签名 macOS (`aarch64-apple-darwin`) 与 Windows 桌面安装包，上传 `latest.json` 并自动发布公开 Release。

## 自动更新

- 基于 Tauri v2 官方 `tauri-plugin-updater` + `tauri-plugin-process` 实现 Ed25519 签名验证与一键下载重启更新。
- 启动时支持静默检查，或在「设置 → 软件更新」中手动检查更新。

## 项目结构

```text
m3u8-downloader/
├── .github/workflows/          # CI 与跨平台发布工作流
├── .editorconfig               # 统一代码缩进与换行规范
├── .gitignore                  # 构建产物、缓存与敏感文件忽略规则
├── DESIGN.md                   # 官方规范设计系统文档与 YAML Token
├── LICENSE                     # MIT 许可证
├── package.json                # 前端依赖与工程化校验脚本
├── src/                        # React + TypeScript 前端应用
│   ├── assets/m3u8-icon.png    # M3U8 索引应用图标
│   ├── components/
│   │   ├── WindowTitlebar.tsx  # Windows / macOS 自适应无边框三栏标题栏
│   │   ├── SegmentedControl.tsx# 滑动指示块分段控件
│   │   ├── ToggleSwitch.tsx    # 统一动画开关组件
│   │   ├── Toast.tsx           # 右下角通知栈
│   │   ├── TaskComposer.tsx    # 新建/编辑任务表单
│   │   ├── TaskModal.tsx       # 居中新建/编辑任务弹窗
│   │   ├── HeaderEditor.tsx    # 请求头 / 文本 JSON / 密钥头编辑器
│   │   ├── TaskList.tsx        # 下载任务队列浮层舞台
│   │   ├── TaskProgressVisual.tsx # 分段格/热力图/速率图与详情面板
│   │   ├── PresetsView.tsx     # 请求头预设管理视图
│   │   ├── SettingsView.tsx    # 应用全局设置与自动更新视图
│   │   └── CurlImportModal.tsx # cURL 导入弹窗
│   ├── hooks/
│   │   └── useUpdater.ts       # Tauri v2 自动更新 Hook
│   ├── store.ts                # 设置、预设与历史任务持久化
│   ├── styles.css              # 全局设计 Token、布局与动效样式
│   └── types.ts
└── src-tauri/                  # Rust 核心下载引擎与 Tauri IPC
    ├── icons/                  # PNG / ICNS / ICO 全尺寸图标
    ├── capabilities/           # Tauri v2 窗口与插件权限
    ├── src/
    │   ├── crypto.rs           # AES-128-CBC 解密与 data URI
    │   ├── downloader.rs       # 并发下载、重试、断点续传与进度事件
    │   ├── error.rs            # 统一错误类型
    │   ├── headers.rs          # 请求头合并、文本/JSON/cURL 解析
    │   ├── lib.rs              # Tauri commands 注册与窗口初始化
    │   ├── merger.rs           # FFmpeg 发现与无损合并/混流
    │   └── parser.rs           # RFC 8216 M3U8 解析器
    └── tests/
        └── integration_download.rs
```
