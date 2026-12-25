# Claude Notify

自托管的 **Claude Code 双端提醒 + 手机远程审批 / 多选 / 打字回复 + 对话实时同步** 系统（基于服务器 Web Push + iOS PWA，免苹果开发者账号、无 7 天签名限制）。

## 核心功能

- **双端即时提醒**：任务完成（`Stop`）、等待输入（`Notification`）、权限审批（`PermissionRequest`）、多选题（`AskUserQuestion`）触发时，Windows/macOS/Linux 本地桌面弹窗 + iPhone 锁屏 APNs 推送同时送达。
- **手机端完整交互**：
  - 权限审批：支持 **允许**、**拒绝（可附带文字原因/指令）**、**切回电脑处理**。
  - 多选题选择（`AskUserQuestion`）：单选/多选卡片 + 自定义输入，提交后直接回传给 Claude Code 继续执行。
  - 实时对话同步 & 远程续聊：自动增量同步 Claude Code 会话记录到手机端，且可在手机端直接打字发送新指令（后台守护进程自动在对应项目目录执行 `claude --resume <session_id> -p "<指令>"`）。
- **通用多设备配对**：支持使用访问密钥（Master Key）或 6 位一次性配对码绑定任意数量的电脑与手机，换机零门槛。

## 手机端（iPhone）首次配置步骤

1. 用 iPhone **Safari** 打开：`https://claudenotify.dukechen.top`
2. 点击底部「分享」按钮 → 选择 **「添加到主屏幕」**。
3. **从桌面图标打开** `ClaudeNotify`，输入访问密钥（或在已登录设备的设置页生成 6 位配对码）登录。
4. 切到 **Settings** 页面，点击 **「开启推送通知」** 并允许系统通知，再点击 **「Test Push」** 验证锁屏推送。

## 换新电脑 / 新增电脑接入

在新电脑上克隆本仓库并安装 `client/` 依赖后，只需执行 2 条命令：

```bash
npm --prefix client install
# 方式 1：用 6 位配对码（推荐，可在手机 PWA 设置页生成）
node client/src/cli.js setup --url https://claudenotify.dukechen.top --code <6位配对码>
# 方式 2：直接用 Master Key
node client/src/cli.js setup --url https://claudenotify.dukechen.top --key <MASTER_KEY>

# 启动后台对话同步 & 远程续聊守护进程
node client/src/cli.js daemon start
```

其他常用命令：
- `node client/src/cli.js status`：查看连接状态、Hooks 与配置
- `node client/src/cli.js test-notify`：测试电脑桌面弹窗 + 手机推送
- `node client/src/cli.js daemon stop`：停止后台守护进程
- `node client/src/cli.js uninstall-hooks`：安全卸载本工具注入的 Hooks（不触碰其他已有 Hooks）

## 服务端部署与证书自动续期

- 服务端目录：`/opt/claude-notify/server`（systemd 服务 `claude-notify.service`，监听 `127.0.0.1:3456`）
- Nginx 配置：`/etc/nginx/sites-enabled/claudenotify.dukechen.top`
- 证书自动续期：`/opt/claude-notify/deploy/renew-cert.sh`（通过 `/etc/cron.d/claudenotify-cert-renew` 每天 03:17 与 15:17 自动检查续期并重载 Nginx，日志位于 `/var/log/claudenotify-cert-renew.log`）
