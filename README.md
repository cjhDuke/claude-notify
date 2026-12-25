<div align="center">

<img src="server/public/icon-192.png" width="88" alt="Claude Notify" />

# Claude Notify

**自托管的 Claude Code 双端即时提醒、手机远程审批与实时对话同步系统**

基于 Web Push（iOS Safari PWA / APNs）与本地守护进程构建，告别第三方网关下无法使用官方 Remote Control 与 iOS 原生 App 7 天重签的困扰。

![Node.js 22+](https://img.shields.io/badge/Node.js-22%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)
![Glisse Liquid Glass](https://img.shields.io/badge/UI-Glisse_Liquid_Glass-CC785C?style=flat-square)
![Web Push APNs](https://img.shields.io/badge/Push-Web_Push_%2F_APNs-000000?style=flat-square&logo=apple&logoColor=white)
![Windows Tray](https://img.shields.io/badge/Desktop-Windows_Tray_%26_Toast-0078D6?style=flat-square&logo=windows&logoColor=white)

</div>

---

## 核心亮点

- **无需官方 Remote Control，无需苹果开发者账号**：完全不依赖 Anthropic 官方远程控制通道，也不必编译原生 iOS App（零 7 天重签烦恼），只需一台带公网 HTTPS 域名的轻量 VPS 即可自托管运行。
- **iPhone Safari PWA + 系统级 APNs 锁屏推送**：添加到 iPhone 主屏幕后直接接入 iOS 系统通知中心，**即使杀掉后台进程，权限审批、多选题与任务完成推送依然秒级触达锁屏**。
- **手机端完整交互闭环**：
  - **权限审批（`PermissionRequest`）**：支持一键 **「允许」**、**「拒绝（可附带文字原因）」** 或 **「回电脑」** 交还终端处理。
  - **交互式多选（`AskUserQuestion`）**：自动渲染选项卡片与补充说明输入框，提交后直接回传给 Claude Code 继续执行。
  - **远程续聊**：直接在手机端打字发送新指令，本地守护进程自动在对应项目目录执行 `claude --resume <session_id> -p "<指令>"` 接续任务。
- **实时对话同步 & 优雅排版**：自动增量解析 Claude Code 会话记录（Transcript），同步真实会话标题，支持 Markdown 列表、行内代码与暗色 fenced 代码块高亮渲染。
- **Windows 原生 Toast 与独立桌面控制台**：
  - 任务完成或等待审批时弹出 Windows 原生通知，展示经过清洗的可读摘要，**点击通知通过 `claude-notify://focus` 本地协议精准切回原对话窗口（Claude Desktop / 终端 / IDE），不再误新开 Claude Desktop 窗口**。
  - 配备独立桌面设置 GUI 与系统托盘后台常驻，采用全新圆角渐变多分辨率应用图标（桌面快捷方式与托盘统一）与高 DPI Win11 风格自适应深浅色右键菜单；支持左键单击托盘秒开控制面板、开机静默自启、自定义「关闭窗口时是否保留托盘后台运行」、本地 HTTP 代理配置、Hooks 一键修复与实时运行日志查看。
- **6 位一次性双向配对**：任意电脑与手机均可通过 6 位临时配对码（5 分钟有效）或 `MASTER_KEY` 在 10 秒内完成绑定与设备管理。
- **暖系编排美学 + 液态玻璃交互**：采用暖米纸（`#FAF9F5`）基底与暖珊瑚（`#CC785C`）点缀，结合 `0kzh/glisse` 无色高透明液态玻璃组件与果冻回弹微动效。

---

## 实机演示画面

### 移动端 PWA（审批 · 对话 · 设置）

<table>
  <tr>
    <th align="center">审批与多选（Inbox）</th>
    <th align="center">实时对话与代码块（Chat）</th>
    <th align="center">推送与 6 位配对（Settings）</th>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/mobile-approval.png" width="260" alt="手机端审批与选择界面" /></td>
    <td align="center"><img src="docs/screenshots/mobile-chat.png" width="260" alt="手机端实时对话与暗色代码块" /></td>
    <td align="center"><img src="docs/screenshots/mobile-settings.png" width="260" alt="手机端推送开关与设备配对界面" /></td>
  </tr>
</table>

### Windows 桌面端设置面板与系统托盘

<div align="center">
  <img src="docs/screenshots/desktop-app.png" width="420" alt="Windows 桌面端 GUI 面板" />
</div>

---

## 架构与工作原理

```mermaid
flowchart LR
    CC["Claude Code CLI / Desktop<br/>(Hooks: PermissionRequest / PreToolUse / Stop / Notification)"] <-->|stdin/stdout JSON| HOOK["client/src/hook.js<br/>+ 本地原生桌面通知"]
    HOOK <-->|HTTPS REST & 长轮询| VPS["自托管中继服务端 (server/)<br/>Express + SQLite + WebSocket Hub + Web Push"]
    DAEMON["client/src/daemon.js<br/>增量同步 Transcript · 执行 claude --resume<br/>托管桌面端 GUI (:3459) & 系统托盘"] <-->|WSS 长连接 & REST| VPS
    VPS -->|VAPNs / Web Push 锁屏推送| IOS["iPhone Safari PWA (web/)<br/>审批 / 多选 / 对话 / 配对"]
    IOS -->|HTTPS 操作 & WSS 实时更新| VPS
```

1. **Hook 拦截与决策等待**：`claude-notify` 在 `~/.claude/settings.json` 中以幂等且无侵入的方式挂载 `SessionStart`、`UserPromptSubmit`、`PermissionRequest`、`PreToolUse`（匹配 `AskUserQuestion`）、`Stop` 与 `Notification` Hooks。当触发权限审批或提问时，`hook.js` 上报事件并长轮询 `/api/actions/:actionId/wait` 等待手机端决策后将标准 JSON 返回给 Claude Code。
2. **后台守护进程（Daemon）**：`daemon.js` 维持与服务端的 WebSocket（`wss://`）长连接，每 3 秒增量同步活跃会话的 `.jsonl` 对话记录，并在收到手机端发来的 `remote_prompt` 时自动调用 `claude --resume <session_id> -p "<text>"` 延续会话。
3. **系统级锁屏推送**：服务端在首次启动时自动生成 VAPID 密钥对并持久化在 `DATA_DIR/vapid.json`；当需要用户介入或任务结束时，通过 `web-push` 向所有已订阅设备发送推送，即便 iPhone PWA 被上划杀掉后台也能唤醒系统锁屏通知。

---

## 完整部署与操作指南

> 以下示例域名均使用 `notify.example.com`，部署前请替换为你的实际域名并提前配置好 DNS A 记录指向 VPS IP。

### 1. 服务端部署（VPS + Nginx + Let's Encrypt HTTPS 自动续期）

**环境要求**：Ubuntu / Debian VPS（已安装 **Node.js 22+**、**Nginx**、**Certbot** 与 `python3-certbot-nginx`）。

1. **拉取代码并安装依赖**：

```bash
sudo mkdir -p /opt/claude-notify
git clone <你的仓库地址> /opt/claude-notify
cd /opt/claude-notify
npm --prefix server install
```

> 如需自行修改并重新构建移动端前端（`web/`），可执行：
> ```bash
> npm --prefix web install && npm --prefix web run build
> ```
> （仓库中的 `server/public/` 已包含预构建产物，直接部署无需额外构建。）

2. **将 Nginx 配置中的示例域名替换为你的域名**（若使用一键脚本，脚本也会自动处理首次 HTTP 申请及后续 HTTPS 配置）：

```bash
sed -i 's/notify.example.com/你的真实域名/g' deploy/nginx-claudenotify.conf
```

3. **运行一键部署脚本**（自动生成 `MASTER_KEY` 与 `server/.env`、注册 `systemd` 服务、申请 Let's Encrypt 证书并配置 Cron 自动续期）：

```bash
sudo bash deploy/setup-server.sh 你的真实域名
```

脚本执行完成后会在终端打印生成的 `MASTER_KEY=...`（也可随时在 `/opt/claude-notify/server/.env` 查看）。

<details>
<summary>手动部署 / 自定义环境变量参考（可选）</summary>

1. 复制环境变量模板并填写密钥与邮箱：
   ```bash
   cp server/.env.example server/.env
   # 编辑 server/.env，设置 MASTER_KEY、VAPID_SUBJECT=mailto:your@email.com 等
   ```
2. 启动服务：
   ```bash
   npm --prefix server start
   ```
3. 证书自动续期任务默认写入 `/etc/cron.d/claudenotify-cert-renew`，每天 `03:17` 与 `15:17` 自动调用 `deploy/renew-cert.sh` 检查续期并重载 Nginx（日志位于 `/var/log/claudenotify-cert-renew.log`）。

</details>

---

### 2. iPhone 手机端接入（Safari PWA + 锁屏推送）

> iOS 系统要求 **iOS 16.4+**，且**必须通过「添加到主屏幕」以独立 PWA 模式打开**才支持系统级 Web Push 推送。

1. 用 iPhone **Safari** 浏览器访问：`https://你的真实域名`（例如 `https://notify.example.com`）。
2. 点击底部工具栏的 **「分享」** 按钮 → 选择 **「添加到主屏幕」** → 确认添加 `ClaudeNotify`。
3. 回到手机桌面，**从 `ClaudeNotify` 图标打开应用**（不要直接在 Safari 标签页内操作）。
4. 在登录页选择以下任一方式绑定：
   - 展开 **「使用管理员密钥（Master Key）登录」**，填入服务端生成的 `MASTER_KEY` 并填写设备名称（如 `My iPhone`）；
   - 或填写已有设备生成的 **6 位配对码**。
5. 登录成功后切到底部 **「设置」** Tab：
   - 点击 **「开启推送通知」**，在系统弹窗中点击 **「允许」**；
   - 点击 **「发送测试推送」**，可锁屏验证是否秒级收到通知。

---

### 3. Windows 电脑端安装与常驻

1. **安装客户端依赖**：

```powershell
cd "c:\path\to\claude notify"
npm --prefix client install
```

2. **初始化配对并自动安装 Claude Code Hooks**（二选一）：

```powershell
# 方式 1：使用手机端「设置」页生成的 6 位配对码（推荐）
node client/src/cli.js setup --url https://notify.example.com --code 123456 --name Workstation-PC

# 方式 2：直接使用服务端 MASTER_KEY
node client/src/cli.js setup --url https://notify.example.com --key <MASTER_KEY> --name Workstation-PC
```

> 若需要通过本地代理访问你的 VPS，可在命令后追加 `--proxy http://127.0.0.1:10808`，或在稍后的桌面端 GUI 中配置。

3. **安装桌面快捷方式 & 开机自启系统托盘**（推荐）：

```powershell
powershell -ExecutionPolicy Bypass -File client/scripts/install-tray-shortcut.ps1
```

该脚本会在：
- **桌面**创建带高清应用图标的 `Claude Notify.lnk`（双击即可唤起独立的桌面端 GUI 控制面板）；
- **Windows 启动目录（Startup）** 创建静默后台托盘快捷方式，开机自动启动守护进程并在右下角系统托盘常驻。

4. **桌面 GUI 面板与常用 CLI 命令**：
   - 在右下角系统托盘图标**左键单击**即可秒开控制面板，**右键**弹出高 DPI 清晰 Win11 风格菜单（自动跟随系统深/浅色主题）。
   - 控制面板支持查看 WebSocket 连接状态、生成/输入 6 位配对码、发送双端测试推送、配置本地代理 / 超时时间 / 桌面弹窗开关 / **关闭窗口时是否保留托盘后台运行**，以及实时查看 `daemon.log`。
   - 命令行常用指令：
     ```powershell
     node client/src/cli.js status           # 查看连接状态、Token 与 Hooks 状态
     node client/src/cli.js test-notify      # 测试本机桌面弹窗 + 手机端推送
     node client/src/cli.js daemon start     # 手动在后台启动守护进程（含 GUI 服务 :3459）
     node client/src/cli.js daemon stop      # 停止后台守护进程
     node client/src/cli.js install-hooks    # 单独重新安装/修复 Claude Hooks
     node client/src/cli.js uninstall-hooks  # 安全卸载本工具注入的 Hooks（不触碰其他已有配置）
     ```

---

### 4. 日常操作指南

- **远程权限审批**：当 Claude Code 需要执行 `Bash` 命令或敏感操作时，手机锁屏和电脑桌面会同时收到提醒。点开推送进入 **「审批」** 页，可选择 **「允许」**、**「拒绝」**（可在上方输入框填写拒绝原因或修正指令）或 **「回电脑」**（放行由本地终端处理）。
- **远程回答多选题**：当 Claude 调用 `AskUserQuestion` 时，手机端会自动展示题目与选项卡片，点选对应选项（如有需要可填补充说明）并点击 **「提交选择」**，结果会即时传回电脑端 Claude 继续工作。
- **手机端直接发新指令**：切到 **「对话」** Tab 点开任意会话，在底部输入框输入指令并发送，电脑端的 `daemon.js` 会自动调用 `claude --resume <sessionId> -p "<指令>"` 在原项目目录继续执行，并将新回复实时同步回手机端。
- **点击电脑弹窗回到原对话窗口**：收到 Windows 右下角 Toast 通知时，直接点击通知卡片即可通过 `claude-notify://focus` 本地协议将焦点精准切回触发通知的原窗口（原 Claude Desktop 窗口，或 VS Code / Cursor / Windows Terminal 等），不会重复新开 Claude Desktop 窗口。

---

## 项目目录结构

```text
claude-notify/
├── server/                         # 自托管中继服务端 (Express + node:sqlite + ws + web-push)
│   ├── src/
│   │   ├── index.js                # HTTP API 入口与静态前端托管
│   │   ├── auth.js                 # Master Key、设备 Token 校验与 6 位配对码逻辑
│   │   ├── db.js                   # SQLite 表结构初始化
│   │   ├── hub.js                  # WebSocket 实时 Hub 与 Hook 长轮询等待队列
│   │   └── push.js                 # VAPID 密钥管理与 Web Push 推送封装
│   ├── public/                     # 移动端 PWA 静态资源与构建产物 (含 manifest.json / sw.js)
│   └── .env.example                # 服务端环境变量示例
├── web/                            # 移动端 PWA 前端源码 (React 19 + Vite + Glisse)
│   └── src/
│       ├── App.jsx                 # 审批、对话、设置主界面与 WebSocket 客户端
│       ├── markdown.js             # Markdown 与代码块渲染器
│       └── index.css               # 暖米纸主题与 Glisse Liquid Glass 样式覆盖
├── client/                         # 电脑端 CLI、Hooks、守护进程与桌面控制面板
│   ├── src/
│   │   ├── cli.js                  # 命令行工具与 Hooks 安装/卸载
│   │   ├── hook.js                 # Claude Code Hooks 处理器
│   │   ├── daemon.js               # 后台同步 Transcript & 执行远程续聊守护进程
│   │   ├── desktop-ui.js           # 本地桌面设置 GUI 后端服务 (127.0.0.1:3459)
│   │   ├── desktop-notify.js       # Windows Toast（含来源窗口捕获与本地聚焦协议）/ macOS / Linux 桌面通知
│   │   ├── tray.ps1                # Windows 系统托盘（高 DPI Win11 风格菜单、左键秒开、优雅退出信号）
│   │   ├── api.js                  # HTTP / WebSocket 代理适配客户端
│   │   ├── config.js               # 本地 ~/.claude-notify 配置与会话状态管理
│   │   └── transcript.js           # Claude Code 会话记录增量解析与标题提取
│   ├── public/                     # 桌面端 GUI 静态页面 (index.html / app.js / styles.css / icon.ico / icon-192.png)
│   └── scripts/
│       ├── install-tray-shortcut.ps1  # 一键创建带新图标的桌面与开机自启快捷方式
│       ├── launch-desktop.vbs      # 无黑框静默拉起托盘与控制面板
│       ├── focus-window.vbs        # 无黑框接收 claude-notify://focus 协议并转交聚焦脚本
│       ├── focus-window.ps1        # Win32 窗口精准查找与前置聚焦脚本
│       └── generate-icon.ps1       # 生成多分辨率 icon.ico 与 icon-192.png 图标
├── deploy/                         # VPS 生产环境部署脚本与 systemd / Nginx 配置
│   ├── setup-server.sh
│   ├── nginx-claudenotify.conf
│   ├── claude-notify.service
│   └── renew-cert.sh
└── docs/
    └── screenshots/                # 演示截图
```

---

## 常见问题 FAQ

<details>
<summary>1. 手机把 ClaudeNotify PWA 划掉（杀后台）后，还能收到锁屏推送吗？</summary>

**可以。** 只要你通过 iPhone **Safari「添加到主屏幕」** 安装了应用并在「设置」页开启过推送权限，推送就会直接经由苹果 APNs 系统通道送达。即使 PWA 不在后台运行，锁屏通知依然会准时弹出；点击通知即可直接唤醒 PWA 并跳到对应审批或对话页面。

</details>

<details>
<summary>2. 手机端发送消息续聊后，电脑上的 Claude Desktop 窗口没有立刻刷新显示怎么办？</summary>

`daemon.js` 在收到手机指令后，会在后台以无头方式调用 `claude --resume <session_id> -p "<指令>"` 将新对话写入本地会话文件（`.jsonl`），并同步回手机端。部分情况下 Claude Desktop 客户端不会实时热重载外部进程追加的记录，你只需在桌面端点击切换一下左侧会话或重新进入该对话即可看到最新上下文（也可以直接点击 Windows Toast 通知切回原窗口查看）。

</details>

<details>
<summary>3. 不手动启动托盘程序会弹通知吗？关闭控制面板窗口后能否一并退出托盘？</summary>

- **桌面弹窗与手机推送**：由 Claude Code Hooks 直接触发 `hook.js`，即便没有启动托盘程序也会正常弹出通知；运行过 `install-tray-shortcut.ps1` 后，托盘与后台 `daemon` 也会随 Windows 开机自动静默启动，无需手动开启。
- **关闭窗口行为**：在控制面板的 **「参数设置」** 中可自由勾选或取消 **「关闭窗口时保留右下角托盘后台运行」**（默认开启；取消勾选并保存后，关闭前端控制面板窗口会自动优雅退出托盘图标与后台服务）。

</details>

<details>
<summary>4. 电脑端需要通过本地代理才能连上 VPS，如何配置？</summary>

有两种方式：
- 在桌面端 GUI 的 **「参数设置」→「本地 HTTP 代理」** 中填入代理地址（如 `http://127.0.0.1:10808`）并点击「保存并重新连接」；
- 或在终端执行 `setup` 时加上 `--proxy http://127.0.0.1:10808`。
客户端会自动识别 `proxyUrl`（以及系统环境变量 `HTTPS_PROXY` / `HTTP_PROXY`），同时对 `127.0.0.1` / `localhost` 本地请求自动直连，互不干扰。

</details>

<details>
<summary>5. 安装 Hooks 会不会覆盖我原本在 ~/.claude/settings.json 里配的其他 Hooks？</summary>

**不会。** `installHooks` 与 `uninstallHooks` 均按条目特征精确识别并幂等增删仅属于 `claude-notify`（`hook.js`）的条目，不会修改或删除你原本配置的任何其他 Hooks 或设置项。

</details>
