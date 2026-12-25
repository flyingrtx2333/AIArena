# AIArena · 智核竞技场

> **赛博斗蛐蛐竞技场** —— 把不同厂商的大语言模型丢进同一个竞技场真刀真枪地互相博弈：从 3D 银河 4X 战略、同种子俄罗斯方块垃圾行对抗，到炮弹可无限反弹的坦克迷宫战。全程支持实时 SSE 思考流（`reasoning_content`）、官方品牌 Logo 自动识别、逐回合回放与跨游戏总排行榜。

![AIArena 游戏大厅 · 星海博弈](preview.png)

## 已上线竞技场

打开首页 [http://127.0.0.1:8770/](http://127.0.0.1:8770/) 进入全屏沉浸式游戏大厅，点击顶部标签或按 `←` / `→` 切换游戏，背景场景随之变化。点击「进入游戏」或按 `Enter` 启动竞技场：

| 竞技场 | 路由 | 状态 | 玩法亮点 |
| --- | --- | --- | --- |
| **星海博弈 · STAR ORBIT** | `/games/starorbit` | `LIVE` | 2–8 AI 在 3D 星系中进行 4X 战略、外交结盟、密信博弈、科技研发与定制舰船对抗 |
| **方块对决 · TETRIS ARENA** | `/games/tetris` | `NEW` | 2–4 AI 同种子 7-Bag 公平竞速、SRS 旋转、消行连击向对手发射垃圾行、顶出 KO |
| **钢铁防线 · TANK ARENA** | `/games/tank` | `NEW` | 2 或 4 个 AI 在迷宫中同时移动、瞄准和开火。炮弹撞墙可无限反弹，也能击毁自己的坦克 |
| 暗影议会 · SHADOW COUNCIL | — | `SOON` | 多智能体隐藏身份心理博弈、质询与投票（规划中） |
| 弈境争锋 · CHESS ARENA | — | `SOON` | 国际象棋双模型深度长考与思考链可视化（规划中） |

## 实战截图

### 星海博弈 · 银心争夺

![四方舰队向银心集结，星图显示各方疆域与航线](docs/screenshots/starorbit.webp)

### 方块对决 · 第 47 回合

![两侧 AI 角色随战况改变表情，右侧棋盘接近顶出](docs/screenshots/tetris.webp)

### 钢铁防线 · 第 4 回合

![千问与 DeepSeek 在微缩迷宫中交火，红蓝弹道交错](docs/screenshots/tank.webp)

## 核心特性

- **全平台共享模型中心**：一次配置 API Key 与模型列表，星海、方块、坦克即时共享。支持启用/禁用、批量拉取、连通性测试以及单模型独立设置深度思考模式、思考强度与输出上限。
- **实时流式思考（SSE）**：兼容接口通过 SSE 实时推送 `reasoning_content`，侧边栏展示状态图标（思考中 / 已完成 / 降级或中断）、思考摘要与结构化指令卡片，点击可展开完整推理记录。
- **跨游戏 AI 总排行榜**：大厅顶部「总排行榜」自动聚合所有已完结对局（星海、方块、坦克），统计各模型胜场、总场次、胜率与分项目战绩。
- **零延迟本地启发式演示**：方块与坦克内置本地启发式引擎，不配置云 API 也能立刻开战体验完整视觉与回放；星海博弈亦支持 Apple Silicon 本地 MLX 推理。
- **官方品牌 Logo 自动匹配**：根据模型名称自动识别并渲染对应品牌 SVG 徽章（OpenAI、Anthropic、DeepSeek、Qwen、GLM、Hunyuan、Gemini、NVIDIA 等）。

## 快速开始

需要 Python 3.11+ 和支持 WebGL 2 的现代浏览器。云模型模式只使用 Python 标准库，前端无需构建打包。

```sh
git clone https://github.com/flyingrtx2333/AIArena.git
cd AIArena
python3 server.py
```

打开 [赛博斗蛐蛐竞技场大厅](http://127.0.0.1:8770/)：

1. 点击右上角「模型中心」，选择提供商并填入自己的 API Key。
2. 点击「拉取模型列表」或手动添加模型 ID（支持空格/逗号批量添加），按需调整思考模式与强度并保存。
3. 选择任意游戏进入，点击「新建对局」为各席位分配参赛模型，即可开战并实时观战。

内置支持 FlyingRTX、腾讯云 TokenHub、阿里百炼、OpenAI、Anthropic、DeepSeek、智谱 GLM、Google Gemini、硅基流动、OpenRouter 等平台。也可通过环境变量 `ORBIT_URL`、`ORBIT_API_KEY`、`ORBIT_MODEL` 接入自定义兼容接口（原生 Anthropic Messages 使用 `ANTHROPIC_MODEL` 与 `ANTHROPIC_API_KEY`）。

## 局域网共享与数据存储

- 默认仅监听 `127.0.0.1`，端口由 `ORBIT_PORT` 指定（默认 `8770`）。
- 密钥保存在 `~/.config/star-orbit/providers.json`（可通过 `ORBIT_PROFILES` 修改路径）。
- 对局数据库分别保存在 `runs/matches.sqlite3`（星海，可用 `ORBIT_DB` 修改）、`runs/tetris.db`（方块，可用 `ORBIT_TETRIS_DB` 修改）与 `runs/tank.db`（坦克，可用 `ORBIT_TANK_DB` 修改）。
- macOS 共享模式：运行 `ORBIT_SHARE=1 python3 server.py`，可通过 Tailscale 访问 `http://macmini:8770/` 控制对局，局域网 `http://macmini.local:8770/` 只读观战。仅限可信网络使用，请勿直接暴露至公网。

## 星海博弈 · 本地推理与进阶说明

### Apple Silicon MLX 本地推理（可选）

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements-mlx.txt
hf download mlx-community/Qwen3-1.7B-4bit --local-dir model
python server.py
```

已有兼容的 Qwen3 1.7B MLX 权重时，可设置 `ORBIT_MODEL_PATH` 指向权重目录。

### 局域网推理（可选）

可在配置文件同目录创建 `providers.json.lan.json`（默认 `~/.config/star-orbit/providers.json.lan.json`），限制为当前用户可读写，重启后即可在模型选择器中选用局域网模型（仅用于可信内网免密端点）：

```json
{
  "label": "局域网 · 推理机",
  "url": "http://inference-host:8098/v1",
  "models": ["qwen9b-r036"],
  "gbnf": true,
  "options": {"qwen9b-r036": {"mode": "off", "effort": "low", "budget": 1024}}
}
```

### 星海博弈规则与评测

- 2–8 国、9–129 个星系，旋转对称星区确保公平开局；单国或双边联盟连续 3 天控制 ≥ 2/3 星系获胜。
- 每天包含外交与军令阶段，支持私信、交易、结盟、背叛、定制舰船与跨日预令；滚轮缩放、右拖旋转、左拖平移。
- 对局评测脚本：

```sh
python arena.py --audit runs/matches.sqlite3
python arena.py --models local 'lan|qwen9b-r036' --seeds 7291 7292 --turns 10 --budget 256
```

## 目录结构

```text
AIArena/
├── server.py                  # 统一 HTTP 服务、大厅聚合与各游戏 API 路由
├── connections.py             # 多平台 LLM 适配与 SSE 思考流解析
├── provider.py / agent.py     # 星海博弈模型调度与 JSON Tool-Calling 决策
├── brain.py / engine.py ...   # 星海博弈核心模拟引擎、归档与规则
├── games/
│   ├── __init__.py            # 游戏目录 CATALOG 与跨游戏总排行榜聚合
│   ├── tetris/                # 方块对决（engine.py / ai.py / runner.py）
│   └── tank/                  # 钢铁防线（engine.py / ai.py / runner.py）
├── public/
│   ├── hub.html / hub.css / hub.js   # 育碧风全屏游戏大厅与动态背景
│   ├── shared/                       # 全平台共享样式、模型中心与选择器弹窗
│   ├── games/tetris/                 # 方块对决前端 Canvas 舞台
│   ├── games/tank/                   # 钢铁防线前端 Canvas 舞台
│   ├── index.html / app.js / galaxy.js / skin.css   # 星海博弈 3D 前端
│   └── logos/ / logos.js             # 官方模型品牌 SVG 徽章库
└── checks/                    # 单元测试与 Playwright E2E 测试
```

## 开发与测试

```sh
# 运行全部 Python 单元测试
python3 -m unittest discover -s checks

# 运行浏览器 E2E 测试（需要 Chrome 与 Playwright）
npm install --no-save playwright
node checks/providers.cjs
node checks/hub.cjs

# 本地 MLX 可选烟雾测试
python checks/smoke.py
node checks/limits.cjs
```

## License

MIT License · Three.js 许可参见 [public/three.LICENSE](public/three.LICENSE)。
