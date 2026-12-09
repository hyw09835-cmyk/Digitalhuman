# Digitalhuman

数字人直播相关代码合集。

## 目录

| 目录 | 说明 |
|------|------|
| `live/` | 数字人直播桥（Vidu S2 组件版舞台、LLM/TTS、动作指令） |
| `danmaku/` | 多平台弹幕采集器（对接 `live` 的 `/api/danmaku`） |

## 快速开始

### 1. 直播桥 `live/`

```bash
cd live
cp config.example.json config.json   # 填入 Vidu / DeepSeek 等密钥
# 可选: echo 'sk-xxx' > key.txt
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python -m src.main
# 打开 http://127.0.0.1:8795/stage
```

### 2. 弹幕采集器 `danmaku/`

```bash
cd danmaku
cp config.example.json config.json   # 配置房间号与转发地址
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
# 按 README 下载对应平台的 douyinLive 等到 bin/
python reader.py --douyin <web_rid> --no-tray
```

> 密钥与个人 `config.json` / `key.txt` 不入库，请本地自行配置。
