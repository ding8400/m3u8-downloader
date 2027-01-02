---
version: alpha
name: M3U8 Studio Minimal
description: Borderless unified-canvas desktop application design system for M3U8 Downloader, grounded in tonal surface separation, calm architectural spacing, hidden scrollbars, and purposeful hue-shifted energy motion.
---

# M3U8 Studio Minimal

## Overview

M3U8 Studio Minimal is a calm, application-grade desktop design system inspired by Google Design's **radical surface simplicity** and **Energy** metaphor. Rather than dividing the application with wireframe borders, full-width header rules, or nested card boxes, the entire window sits on a single continuous neutral shell canvas (`#FAFAFA` in light mode, `#111113` in dark mode).

Hierarchy emerges from three deliberate structural choices:

- **Borderless 3-zone window chrome**: The custom titlebar blends seamlessly into the shell canvas with zero bottom border line and zero vertical separator lines between controls. macOS native traffic lights are positioned precisely at `x: 16px, y: 24px` so their vertical center aligns pixel-for-pixel with the `44px` header (`centerY = 22px`).
- **Unified shell + inset stage**: All three views (`下载`, `请求头预设`, `设置`) share one full-width elevated `16px` rounded inset stage over the shell canvas. Task creation and editing live inside a centered **Task Modal** dialog (silent `⌘N` / `Ctrl+N` shortcut), keeping the main task queue spacious and task-driven.
- **Focused hue-shifted energy, real-data telemetry & hidden scrollbars**: Scrollbars are visually hidden across all scrollable panes while preserving native wheel and trackpad scrolling. Cobalt blue (`#1A73E8`) shifting toward electric cyan (`#06B6D4`) drives brand cues, focus rings, active switches, **segmented usage blocks**, **segment usage heatmaps**, **radial speed sparklines**, and primary task actions.

## Colors

The system defines paired `light` (default) and `dark` palettes using hue-shifted blues and high-contrast neutrals meeting WCAG AA contrast (`4.5:1` for body and secondary copy).

```yaml
colors:
  light:
    primary: "#1A73E8"
    primaryHover: "#1557B0"
    accentCyan: "#06B6D4"
    accentSoft: "rgba(26, 115, 232, 0.09)"
    canvas: "#FAFAFA"
    surface: "#FFFFFF"
    surfaceRow: "#F5F5F5"
    surfaceRowHover: "#EFEFEF"
    surfaceInput: "#FFFFFF"
    surfaceSubtle: "#EDEDED"
    surfaceDisabled: "#E5E5E5"
    textPrimary: "#171717"
    textMuted: "#525252"
    textSubtle: "#666666"
    textDisabled: "#A3A3A3"
    border: "rgba(0, 0, 0, 0.07)"
    borderStrong: "rgba(0, 0, 0, 0.14)"
    success: "#137333"
    warning: "#B45309"
    danger: "#D93025"
    dangerSoft: "rgba(217, 48, 37, 0.09)"
    winCloseHover: "#E81123"
  dark:
    primary: "#60A5FA"
    primaryHover: "#3B82F6"
    accentCyan: "#22D3EE"
    accentSoft: "rgba(96, 165, 250, 0.15)"
    canvas: "#111113"
    surface: "#18181B"
    surfaceRow: "#202024"
    surfaceRowHover: "#27272B"
    surfaceInput: "#18181B"
    surfaceSubtle: "#27272A"
    surfaceDisabled: "#2E2E32"
    textPrimary: "#FAFAFA"
    textMuted: "#A1A1AA"
    textSubtle: "#8E8E98"
    textDisabled: "#63636B"
    border: "rgba(255, 255, 255, 0.07)"
    borderStrong: "rgba(255, 255, 255, 0.14)"
    success: "#4ADE80"
    warning: "#FBBF24"
    danger: "#F87171"
    dangerSoft: "rgba(248, 113, 113, 0.13)"
    winCloseHover: "#E81123"
```

## Typography

Typography follows **Apple macOS HIG** (`Title 3 / Headline / Body / Caption`) and **Linear Desktop** desktop-ergonomic sizing, relying on weight and luminance contrast instead of oversized jumps:

- **`title` (`16px` / `600`)**: Reserved strictly for primary view, stage, modal, and empty-state titles (`下载队列`, `请求头预设`, `设置`).
- **`brand` (`14px` / `700`)**: Titlebar wordmark `M3U8` paired cleanly with the `20×20` mark.
- **`body` (`14px` / `400`–`600`)**: Standard content, proportional text inputs, task filenames, preset names, switch labels, and the primary `开始下载` button.
- **`ui` / `sectionHeadline` (`13px` / `500`–`600`)**: Desktop UI chrome workhorse for left-rail section headlines (`播放列表地址`, `自定义请求头`, `输出位置`, `本次覆盖参数`), settings group titles, buttons, and segmented controls.
- **`caption` (`12px` / `400`–`500`)**: Field labels, helper descriptions, quick-add links, status readouts, and compact metadata.
- **`monoInput` (`13px`) / `monoMeta` (`12px`)**: `JetBrains Mono` strictly for URLs, header keys/values, and file paths (`tabular-nums` on the primary sans family for all metrics).

```yaml
typography:
  title:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: -0.02em
  brand:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 14px
    fontWeight: 700
    lineHeight: 1.0
    letterSpacing: -0.02em
  body:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.45
    letterSpacing: 0em
  ui:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: -0.005em
  sectionHeadline:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 13px
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: -0.005em
  caption:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.4
    letterSpacing: 0em
  monoInput:
    fontFamily: "JetBrains Mono"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: 0em
  monoMeta:
    fontFamily: "JetBrains Mono"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.45
    letterSpacing: 0em
```

## Layout & Spacing

The window uses a **Unified Shell + Inset Stage** architecture built on a `4px` base grid, with scrollbars hidden globally (`scrollbar-width: none` and `::-webkit-scrollbar { display: none; }`).

- **Borderless 3-Zone Titlebar**: Left zone houses the `M3U8` mark (`padding-left: 86px` on macOS for exact clearance past `x: 16..70px` native traffic lights, `16px` on Windows). Center zone holds the sliding `SegmentedControl` navigation (`下载` / `请求头预设` / `设置`). Right zone holds the FFmpeg status readout, theme toggle, and Windows 11 Minimize / Maximize / Close controls (`46px` wide, zero vertical separator lines).
- **macOS Traffic Light Alignment**: `trafficLightPosition: { x: 16, y: 24 }` aligns native buttons vertically to `centerY = 22px`, matching the `44px` header centerline.
- **Task-Driven Workbench (`下载`)**: Full-width inset elevated stage (`16px` radius, `14px` outer margin) anchored by `+ 新建任务` (`⌘N`), `导入 cURL`, status filter, search, batch selection bar (`全部暂停` / `全部重试` / `批量删除`), and a 4-mode progress visualization switcher (`分段格` / `热力图` / `速率图` / `进度条`).
- **Slide-Over Task Drawer**: `min(480px, 92vw)` right-edge drawer triggered by `+ 新建任务`, `编辑重下`, `导入 cURL`, or preset application (`应用到下载任务`).
- **Inset Elevated Stage**: Shared identically across `下载任务`, `请求头预设`, and `设置`.

```yaml
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 20px
  xxl: 24px
  titlebarMac: 44px
  titlebarWin: 40px
  trafficLightX: 16px
  trafficLightY: 24px
  composerWidth: 436px
  stageInset: 14px
```

## Elevation & Depth

Depth is expressed through subtle tonal contrast rather than stacked borders:

- **Level 0 (Shell Canvas)**: Flat `--bg` hosts the borderless window header and left composer rail.
- **Level 1 (Inputs & Inset Stage)**: Crisp `--surface` stage floats gently above the shell canvas via `1px solid var(--border)` and diffused ambient shadow.
- **Level 2 (Modal & Toast Overlay)**: Modals use a frosted backdrop and soft spread shadow; bottom-right toast notifications lift above all views.
- **Flat Tonal Rows**: Task items, preset rows, and settings groups use soft tonal fills (`--surface-row`) with zero nested card borders.

## Shapes

All contours mirror hardware-unified rounded geometry: small controls at `8px`, inputs/buttons/toasts at `10px`, task rows and settings cards at `12px`, inset stages and modals at `16px`, and switches, status dots, and progress tracks as full pills.

```yaml
rounded:
  sm: 8px
  md: 10px
  lg: 12px
  xl: 16px
  full: 9999px
```

## Motion & Micro-interaction

Motion communicates state and spatial continuity without visual noise:

- **Sliding active pill** on every `SegmentedControl` (view switch, header mode, queue filter, theme switcher).
- **View & item entrance** (`viewEnter` / `itemEnter`) when switching views, adding header rows, or rendering alerts and tasks.
- **Smooth Grid accordion** (`grid-template-rows: 0fr -> 1fr`) for per-task overrides and expandable request header drawers.
- **Energy shimmer & breathing dot** strictly on active downloading and merging tasks.
- **Toggle switch** thumb translation and **modal / toast** spring-like ease-out entrances.
- Explicit CSS property transitions only (zero `transition: all`) and full `@media (prefers-reduced-motion: reduce)` support.

```yaml
motion:
  fast:
    duration: 140ms
    delay: 0ms
    timingFunction: "cubic-bezier(0.22, 1, 0.36, 1)"
  standard:
    duration: 180ms
    delay: 0ms
    timingFunction: "cubic-bezier(0.22, 1, 0.36, 1)"
  viewEnter:
    duration: 220ms
    delay: 0ms
    timingFunction: "cubic-bezier(0.22, 1, 0.36, 1)"
  progress:
    duration: 220ms
    delay: 0ms
    timingFunction: "cubic-bezier(0.22, 1, 0.36, 1)"
  shimmer:
    duration: 1800ms
    delay: 0ms
    timingFunction: "ease-in-out"
```

## Voice & Content Strategy

UI copy is concise, direct, and written in natural Simplified Chinese:

- Lead with clear action labels (`解析`, `导入 cURL`, `存为预设`, `应用到下载任务`, `开始下载`).
- Avoid filler adjectives, marketing slogans, and em-dashes in interface strings.
- Confirm state changes (preset saved/applied, URL copied, download queued) via transient bottom-right toast notifications.

## Components

Reference implementations live in `@src/components/WindowTitlebar.tsx`, `@src/components/SegmentedControl.tsx`, `@src/components/ToggleSwitch.tsx`, `@src/components/Toast.tsx`, `@src/components/TaskModal.tsx`, `@src/components/TaskComposer.tsx`, `@src/components/HeaderEditor.tsx`, `@src/components/TaskList.tsx`, `@src/components/TaskProgressVisual.tsx`, `@src/components/PresetsView.tsx`, `@src/components/SettingsView.tsx`, `@src/components/CurlImportModal.tsx`, `@src/hooks/useUpdater.ts`, `@src/store.ts`, and `@src/styles.css`.

```yaml
components:
  titlebar:
    background: transparent
    macHeight: "{spacing.titlebarMac}"
    winHeight: "{spacing.titlebarWin}"
    borderBottom: none
    typography: "{typography.brand}"
  segmentedControl:
    background: "{colors.light.surfaceSubtle}"
    activeBackground: "{colors.light.surface}"
    borderRadius: "{rounded.sm}"
    typography: "{typography.ui}"
  toggleSwitch:
    activeBackground: "{colors.light.primary}"
    inactiveBackground: "{colors.light.surfaceSubtle}"
    borderRadius: "{rounded.full}"
  composerInput:
    background: "{colors.light.surfaceInput}"
    border: "{colors.light.border}"
    borderRadius: "{rounded.md}"
    typography: "{typography.body}"
  primaryButton:
    background: "{colors.light.primary}"
    backgroundDisabled: "{colors.light.surfaceDisabled}"
    textDisabled: "{colors.light.textDisabled}"
    borderRadius: "{rounded.md}"
    padding: "11px 18px"
  queueStage:
    background: "{colors.light.surface}"
    border: "{colors.light.border}"
    borderRadius: "{rounded.xl}"
    margin: "{spacing.stageInset}"
  taskRow:
    background: "{colors.light.surfaceRow}"
    hoverBackground: "{colors.light.surfaceRowHover}"
    borderRadius: "{rounded.lg}"
    padding: "14px 16px"
  toast:
    background: "{colors.light.surface}"
    border: "{colors.light.borderStrong}"
    borderRadius: "{rounded.md}"
    typography: "{typography.body}"
```

## Do's and Don'ts

- **Do** keep the window header completely borderless and vertically aligned with macOS `trafficLightPosition: { x: 16, y: 24 }`.
- **Do** hide scrollbars globally while keeping native scrolling responsive.
- **Do** reuse `SegmentedControl`, `ToggleSwitch`, and `ToastStack` across all views for uniform interaction feel.
- **Do** style disabled primary actions with dedicated neutral tokens (`surfaceDisabled` and `textDisabled`).
- **Do** honor `prefers-reduced-motion` across all keyframe animations and transitions.
- **Don't** add bottom border lines to the titlebar, vertical divider lines between header controls, or nested card-in-card cages.
- **Don't** use `transition: all` in CSS stylesheets.
- **Don't** place text smaller than `12px` anywhere in the interface.
