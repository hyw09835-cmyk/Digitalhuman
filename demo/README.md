# Script Studio（功能向 Demo）

**UE AI** 剧本工作区 Demo。对照行业产品 UI，并按 **OpenDraft / Proscenium / SimpleDraft** 一类开源剧本工具补齐真实逻辑（不是空壳）。

## 已落地的真实逻辑

| 能力 | 说明 |
| --- | --- |
| Enter / Tab 元素流 | 场次→动作、角色→对白等（OpenDraft 风格 lookup） |
| ⌘/Ctrl 1–8 | 快速切换元素类型 |
| SmartType | 角色 / 场次前缀 / 地点 / 日夜 / 转场补全（↑↓ Enter/Tab） |
| 自动格式 | 角色拉丁大写、转场补全冒号、括号规范化 |
| 实体派生 | 写作时自动更新角色、地点、统计、分镜 |
| 场次跳转 | 场次/分镜点击跳到正文对应 scene heading |
| 大纲同步 | 手动「从剧本同步」或自动同步 |
| Fountain | 导入 / 导出 `.fountain`（开源生态通用标记） |
| 本地持久化 | `localStorage` 自动保存项目（无后端） |
| DeepSeek Agent | 思考轨迹 + 工具调用（改项目/大纲/插删节点/整稿），逐步执行 |
| 快捷指令 | 整理格式 / 总结大纲 / 生成开场 |
| @ 提及 | 动作/对白中输入 `@` 补全角色名 |
| 节拍 | 从大纲/场次生成戏剧节拍，可跳转关联场次 |
| 版本历史 | 本地命名快照与一键还原 |
| 卡片 | 右侧「卡片」展示真实场次/角色，可跳转 |

**不含**：视频生成、协作 CRDT 后端。

## 启动

```bash
cd demo
npm install
npm run dev
```

DeepSeek：右下角 **UE AI → 齿轮** 填 API Key，或 `.env` 中 `VITE_DEEPSEEK_API_KEY`。弹框打开时按钮平滑消失。

按钮微交互实验室：`http://localhost:5173/#/buttons`（左侧栏 Sparkles 也可进入）。

## 建议自测

1. 在角色行输入「玛」→ SmartType 出现 → Enter 补全  
2. 写新场次标题 → 右侧统计/地点/分镜更新  
3. 场次页点击 SC → 跳回剧本  
4. 导出 Fountain → 再导入  
5. 选中对白 → AI 改写 → 只替换选区  

## 结构

```text
features/editor/   TipTap 扩展、Fountain、SmartType、shots 派生
features/ai/       DeepSeek 直连
entities/project/  Zustand + localStorage 持久化
```
