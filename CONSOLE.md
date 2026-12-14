# 小鱼控制台（属于直播引擎项目）

控制台是数字人直播引擎（`backend/`）的一部分，不是独立项目：

```
Digitalhuman/
  backend/                 # 数字人直播引擎（一个项目）
    console/
      frontend/            # 登录 / 套餐充值页
      server/              # Go 账户服务 :8080
    src/ · stage/ · …      # 直播桥 :8795
    config.json            # 运营侧密钥（用户不可见）
  danmaku/                 # 弹幕采集器（另一个项目）
```

## 产品模式：积分套餐

- **终端用户**：注册/登录 → 购买积分套餐 → 进入直播台开播。页面上**不填写**任何 Vidu / DeepSeek / RTC Key。
- **平台运营**：在 `backend/config.json` 配置供应商密钥；用户消耗的是平台账户积分。
- **计费**：约 **1 积分/秒**；开播至少 **60 积分**；积分耗尽会自动结束本场。
- **入口**：浏览器只开 `:8080`（登录、买套餐、直播台 `/stage` 经控制台反代并计费）。

## 快速启动

```bash
# 1) 直播桥（需已配置 backend/config.json 密钥）
cd backend
.venv/bin/python -m src.main --no-browser

# 2) 控制台
cd console/server
./bin/console-server
# 或：CGO_ENABLED=1 go run ./cmd/server
```

或双击根目录：`启动-控制台.command` / `启动-全链路.command`。

默认账号：`admin` / `admin123`（初始赠送 1000 积分）。

## 环境变量

| 变量 | 默认 | 说明 |
|------|------|------|
| `CONSOLE_ADDR` | `:8080` | 监听地址 |
| `CONSOLE_DSN` | SQLite | 数据库 |
| `CONSOLE_BRIDGE_URL` | `http://127.0.0.1:8795` | 直播桥 |
| `CONSOLE_STAGE_URL` | `/stage` | 直播台路径 |
| `CONSOLE_FRONTEND` | 自动探测 `../frontend` | 静态前端 |
| `CONSOLE_JWT_SECRET` | 开发默认值 | 生产务必更换 |

## 弹幕

```bash
backend/.venv/bin/python danmaku/douyin_relay.py --room <房间号> --verbose
```
