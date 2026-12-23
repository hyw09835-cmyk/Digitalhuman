# 数字人控制台：从买服务器到上线

面向本仓库 **Go 控制台 `:8080` + Python 直播桥 `:8795` + 静态前端** 的单机公网部署。

默认假设：

- 云厂商：阿里云 / 腾讯云
- 系统：Ubuntu 22.04 LTS（x86_64）
- 单机即可；TTS 使用 `edge`（无需 GPU）
- 域名已备案（国内 80/443 对外）；也可先用公网 IP + HTTP 冒烟
- OmniVoice / GPU 音色另开机器，不在本文范围

**不要把 `backend/config.json`、`key.txt`、API Key 提交进 Git。**

配套文件在 [`deploy/`](deploy/)：

| 路径 | 用途 |
|------|------|
| [`deploy/env.example`](deploy/env.example) | 控制台生产环境变量模板 |
| [`deploy/nginx/`](deploy/nginx/) | Nginx 反代 + WebSocket map |
| [`deploy/systemd/`](deploy/systemd/) | bridge / console 守护进程 |
| [`deploy/scripts/bootstrap-ubuntu.sh`](deploy/scripts/bootstrap-ubuntu.sh) | 新机装依赖 |
| [`deploy/scripts/install-app.sh`](deploy/scripts/install-app.sh) | 装应用、编译、装 unit |

---

## 目标架构

浏览器只访问 **443**。Nginx 反代到本机 Go 控制台；控制台再反代 `/stage` 等到本机 Python 桥。**8795 / 8080 不对公网开放。**

```mermaid
flowchart LR
  User[Browser] -->|HTTPS_443| Nginx
  Nginx -->|proxy_pass| Console["Go_console_127.0.0.1:8080"]
  Console -->|"/stage_and_live_API"| Bridge["Python_bridge_127.0.0.1:8795"]
  Bridge -->|HTTPS| Vidu[Vidu_cloud]
  Bridge -->|HTTPS| LLM[DeepSeek_API]
  Bridge -->|HTTPS| TTS[edge_tts]
```

入口行为与本地一致：用户打开域名 → 登录 / 买套餐 → 「进入直播台」走同域 `/stage`（见 [`CONSOLE.md`](CONSOLE.md)）。

---

## 1. 购买并初始化云服务器

### 1.1 选配建议（edge TTS、无本机大模型）

| 项 | 建议 | 说明 |
|----|------|------|
| CPU | 4 vCPU 起 | 开播时 LLM/TTS/桥并发；2 核可试跑 |
| 内存 | 8 GB 起 | SQLite + Python + Go 同机 |
| 磁盘 | 40 GB SSD+ | 系统 + 代码 + 日志；录播另加盘 |
| 带宽 | 5 Mbps 起 | 页面与信令；音视频走 Vidu/RTC 云，不主要吃你带宽 |
| 地域 | 靠近用户 | 华东/华南常见 |
| 镜像 | Ubuntu 22.04 64 位 | 与脚本一致 |
| GPU | **不需要** | `tts.provider=edge` |

Vidu / DeepSeek / RTC 费用在各自云控制台，不按这台机 GPU 算。

### 1.2 下单后立刻做的事

1. **记下公网 IP**（或绑定弹性公网 IP，避免重启丢 IP）。
2. **安全组**只放行：
   - `22`（建议改成你的办公 IP，不要 `0.0.0.0/0` 长期裸奔）
   - `80`、`443` → `0.0.0.0/0`
   - **不要**放行 `8080`、`8795`
3. SSH 登录（把密钥或密码换成你的）：

```bash
ssh root@你的公网IP
# 或：ssh -i ~/.ssh/your.pem ubuntu@你的公网IP
```

4. （可选）改 SSH 端口、关密码登录、只留密钥——生产强烈建议。

### 1.3 一键装系统依赖

把本仓库同步到机器后（见第 3 节），在仓库根执行：

```bash
sudo bash deploy/scripts/bootstrap-ubuntu.sh
```

脚本会安装：Python 3.12、Go 1.23、ffmpeg、nginx、certbot、SQLite 开发库、UFW（22/80/443），并创建系统用户 `xiaoyu` 与目录 `/opt/xiaoyu`。

没有仓库时也可先手工装齐再同步代码；清单与脚本内 `apt-get install` 一致。

**本步完成标准**：能 SSH 登录；`python3.12 --version`、`go version`、`ffmpeg -version`、`nginx -v` 正常；安全组未开 8080/8795。

---

## 2. 域名、备案与 HTTPS

### 2.1 域名解析

在域名 DNS 加 **A 记录**：

- 主机记录：`live`（或 `@`）
- 记录值：服务器公网 IP
- TTL：10 分钟

等待生效：

```bash
dig +short live.example.com
# 应返回你的公网 IP
```

### 2.2 国内备案说明

在中国大陆云厂商对 **80/443 对公网提供网站服务** 通常需要：

1. 域名实名 + ICP 备案（走阿里云/腾讯云备案系统）
2. 备案通过后再把站点正式挂到 80/443

**未备案时的验证路径**：安全组临时放行，用 IP + HTTP（见 Nginx 配置文件底部注释的「仅有公网 IP」server 块），只给自己冒烟，不要当正式对外产品页。

### 2.3 Nginx + Let's Encrypt

1. 编辑站点配置，替换域名：

```bash
sudo nano /etc/nginx/sites-available/xiaoyu-console.conf
# 把 your.domain.com 全部换成 live.example.com
```

模板来源：[`deploy/nginx/xiaoyu-console.conf`](deploy/nginx/xiaoyu-console.conf)。  
另需 map：[`deploy/nginx/00-map-upgrade.conf`](deploy/nginx/00-map-upgrade.conf) → `/etc/nginx/conf.d/`。

2. **首次申请证书前**：443 server 块里的证书路径还不存在。两种做法任选：

- **推荐**：先只启用 80 跳转 + ACME location，或暂时注释掉整个 443 server，用 certbot `--nginx` 自动改配置；
- 或先 `certbot certonly --webroot -w /var/www/certbot -d live.example.com`，再打开 443 块。

示例：

```bash
sudo mkdir -p /var/www/certbot
# 应用已安装且 Nginx 已指向 8080 后：
sudo certbot --nginx -d live.example.com
sudo nginx -t && sudo systemctl reload nginx
```

3. 证书自动续期检查：

```bash
sudo certbot renew --dry-run
```

**本步完成标准**：`https://live.example.com` 证书有效；HTTP 跳转到 HTTPS；浏览器无「不安全」提示。

---

## 3. 部署应用代码与密钥

### 3.1 同步代码到 `/opt/xiaoyu/backend`

任选其一：

```bash
# A) git（服务器装好 git 后）
sudo mkdir -p /opt/xiaoyu
sudo chown "$USER":"$USER" /opt/xiaoyu
git clone <你的仓库URL> /opt/xiaoyu/repo
# 业务目录约定为 /opt/xiaoyu/backend —— 可直接 clone 到该路径，或：
sudo rsync -a /opt/xiaoyu/repo/backend/ /opt/xiaoyu/backend/
sudo chown -R xiaoyu:xiaoyu /opt/xiaoyu

# B) 本机打包上传
rsync -avz --exclude '.venv' --exclude '.git' \
  ./backend/ root@你的公网IP:/opt/xiaoyu/backend/
```

同时把仓库里的 `deploy/` 放到服务器可访问处（例如 `/opt/xiaoyu/repo/deploy` 或与 `install-app.sh` 同仓库根）。

### 3.2 一键安装应用

在**仓库根**（含 `deploy/` 与 `backend/`）执行：

```bash
sudo bash deploy/scripts/install-app.sh
```

脚本会：

- 创建 `xiaoyu` 用户与 `/opt/xiaoyu/{data,deploy}`
- `python3.12 -m venv` + 装 [`backend/requirements.txt`](backend/requirements.txt)
- `CGO_ENABLED=1 go build -o bin/console-server ./cmd/server`
- 若无 `config.json`，从 `config.example.json` 复制并 `chmod 600`
- 写入 `/opt/xiaoyu/deploy/console.env`（并尽量自动生成 JWT）
- 安装 systemd unit 与 Nginx 模板

### 3.3 必改：运营密钥 `config.json`

```bash
sudo -u xiaoyu nano /opt/xiaoyu/backend/config.json
```

至少确认：

- `vidu.api_key` / `api_keys`
- `llm`（DeepSeek）与同目录 `key.txt` 或环境变量
- `rtc`（managed / artc / trtc，按你实际）
- **`tts.provider` 设为 `"edge"`**（无 GPU 默认）
- `avatar.avatar_id` 或 `image_uri`

对照模板：[`backend/config.example.json`](backend/config.example.json)。

### 3.4 必改：控制台环境变量

```bash
sudo nano /opt/xiaoyu/deploy/console.env
```

关键项（见 [`deploy/env.example`](deploy/env.example)）：

| 变量 | 生产值 |
|------|--------|
| `CONSOLE_ADDR` | `127.0.0.1:8080`（只本机，交给 Nginx） |
| `CONSOLE_BRIDGE_URL` | `http://127.0.0.1:8795` |
| `CONSOLE_FRONTEND` | `/opt/xiaoyu/backend/console/frontend` |
| `CONSOLE_DSN` | `file:/opt/xiaoyu/data/console.db?...` |
| `CONSOLE_JWT_SECRET` | 长随机串（**禁止**用开发默认值） |
| `CONSOLE_CORS_ORIGIN` | 正式环境可改为 `https://live.example.com` |

```bash
# 手动生成 JWT 示例
openssl rand -hex 32
```

**本步完成标准**：`/opt/xiaoyu/backend/.venv` 存在；`bin/console-server` 已编译；`config.json` 与 `console.env` 权限收紧且密钥已填。

---

## 4. systemd 守护与开机自启

unit 文件：

- [`deploy/systemd/xiaoyu-bridge.service`](deploy/systemd/xiaoyu-bridge.service) — Python 桥，绑 `127.0.0.1:8795`
- [`deploy/systemd/xiaoyu-console.service`](deploy/systemd/xiaoyu-console.service) — Go 控制台，读 `EnvironmentFile=`

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now xiaoyu-bridge
sudo systemctl enable --now xiaoyu-console

sudo systemctl status xiaoyu-bridge --no-pager
sudo systemctl status xiaoyu-console --no-pager
```

看日志：

```bash
sudo journalctl -u xiaoyu-bridge -f
sudo journalctl -u xiaoyu-console -f
```

本机探活（应在服务器上执行）：

```bash
curl -sS http://127.0.0.1:8080/api/health
# 期望 JSON 里 ok=true，且 bridge_ok=true
curl -sS -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8795/stage
```

重启 / 更新后：

```bash
# 改了 config.json
sudo systemctl restart xiaoyu-bridge

# 改了 console.env 或重新 go build
sudo systemctl restart xiaoyu-console
```

**本步完成标准**：开机后两服务 `active (running)`；本机 `/api/health` 的 `bridge_ok` 为 true；公网无法直接访问 `:8795`。

---

## 5. 上线冒烟检查清单

在浏览器与服务器上逐项打勾。

### 5.1 网络与证书

- [ ] `https://你的域名/` 打开登录页（控制台前端）
- [ ] 证书有效，HTTP 自动跳 HTTPS
- [ ] 云安全组 + UFW：**无** 8080/8795 对公网

### 5.2 账户与套餐

- [ ] 默认账号登录后立刻改密，或注册新账号（开发默认见 [`CONSOLE.md`](CONSOLE.md)：`admin` / `admin123`）
- [ ] `/api/health` 经域名可访问：`curl -sS https://你的域名/api/health`
- [ ] 仪表盘能看到积分 / 套餐入口

### 5.3 直播台链路

- [ ] 登录后「进入直播台」打开同域 `/stage`（不是裸 `:8795`）
- [ ] 开播前积分 ≥ 60；能开始连线（依赖 Vidu/RTC/LLM 密钥正确）
- [ ] 结束直播后积分有扣减（约 1 积分/秒）

### 5.4 失败时先看

| 现象 | 先查 |
|------|------|
| 502 / 「直播桥未连接」 | `systemctl status xiaoyu-bridge`；`journalctl -u xiaoyu-bridge` |
| 登录页空白 | `CONSOLE_FRONTEND` 路径是否指向含 `index.html` 的目录 |
| HTTPS 失败 | DNS、备案、certbot、Nginx `server_name` |
| 开播失败 | `config.json` 的 Vidu / RTC / LLM；桥日志 |
| TTS 无声 | 确认 `tts.provider=edge`；出网是否可达微软 edge-tts |

### 5.5 生产安全提醒

1. **轮换**曾出现在仓库或聊天记录里的 API Key。
2. 改掉默认管理员密码；生产 JWT 必须随机。
3. `config.json`、`console.env`、`key.txt` 权限 `600`，属主 `xiaoyu`（env 可由 `root:xiaoyu`）。
4. 定期 `journalctl` 与磁盘空间；SQLite 文件在 `/opt/xiaoyu/data/`，注意备份。
5. 支付若仍是 `mock-pay`，上线前需换成真实支付，否则勿对真实用户收费。

**本步完成标准**：域名 HTTPS 可登录 → 进直播台 → 试开播/停播；安全组无多余端口；密钥未进 Git。

---

## 常用运维命令速查

```bash
# 服务
sudo systemctl restart xiaoyu-bridge xiaoyu-console
sudo systemctl status xiaoyu-bridge xiaoyu-console --no-pager

# 日志
sudo journalctl -u xiaoyu-bridge -n 200 --no-pager
sudo journalctl -u xiaoyu-console -n 200 --no-pager

# Nginx
sudo nginx -t && sudo systemctl reload nginx

# 健康检查
curl -sS https://你的域名/api/health | python3 -m json.tool
```

更新代码后最小流程：

```bash
# 同步 backend 后
sudo -u xiaoyu bash -lc 'cd /opt/xiaoyu/backend && .venv/bin/pip install -r requirements.txt'
sudo -u xiaoyu bash -lc 'cd /opt/xiaoyu/backend/console/server && CGO_ENABLED=1 go build -o bin/console-server ./cmd/server'
sudo systemctl restart xiaoyu-bridge xiaoyu-console
```

---

## 与本地开发的差异

| | 本地 | 线上 |
|--|------|------|
| 入口 | `http://127.0.0.1:8080` | `https://域名` → Nginx → `127.0.0.1:8080` |
| 桥 | 可直接打开 `:8795/stage` | 只经控制台 `/stage`；8795 仅本机 |
| TTS | 可为 OmniVoice/GPU | 默认 `edge` |
| JWT | 开发默认值 | **必须**更换 |
| 进程 | 手动 / `.command` | systemd |

本地快速启动仍见 [`CONSOLE.md`](CONSOLE.md)。
