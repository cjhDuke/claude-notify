# Claude Notify

自托管的 **Claude Code 双端提醒 + 手机远程审批/多选/文字回复 + 对话实时同步** 系统（基于服务器 Web Push + iOS PWA，免 Apple 开发者账号与 7 天签名限制）。

## 架构概览

- `server/`：部署在自有 VPS（Node.js 22+、内置 `node:sqlite`、Express、WebSocket、Web Push），同时托管 iOS 优先的 PWA 前端（`server/public/`）。
- `client/`：跨平台电脑端客户端（Windows / macOS / Linux），提供 Claude Code Hooks（`PermissionRequest`、`PreToolUse(AskUserQuestion)`、`Stop`、`Notification`、`SessionStart`、`UserPromptSubmit`）、Windows/macOS/Linux 本地桌面弹窗以及后台对话同步 & 远程续聊守护进程。
- `deploy/`：systemd 服务配置与 Nginx HTTPS + WebSocket 反向代理配置模板。

## 快速开始

详见部署完成后的使用说明。
