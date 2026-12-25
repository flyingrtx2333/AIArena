# StarOrbit · 星海博弈

Watch independent language models build empires, negotiate, trade and fight in a 3D galaxy. Bring your own chat API or run Qwen locally on Apple Silicon. The browser is a spectator console with replay and per-match token analytics.

![六国测试局的星图与用量面板](preview.png)

## 快速开始

需要 Python 3.11+ 和支持 WebGL 2 的现代浏览器。云模型模式只使用 Python 标准库，前端无需打包。

```sh
git clone https://github.com/flyingrtx2333/StarOrbit.git
cd StarOrbit
python3 server.py
```

打开 [观测台](http://127.0.0.1:8770/)，进入「模型设置」，选择提供商并输入自己的 API Key。拉取模型或手动填写支持 Chat Completions 的模型 ID，每行一个。保存后返回「新对局」，分别为各国选择模型。

内置 FlyingRTX、腾讯云 TokenHub、TokenHub.com、阿里百炼、OpenAI、DeepSeek 和 OpenRouter。也可以设置环境变量 `ORBIT_URL`（完整聊天端点）、`ORBIT_API_KEY` 和 `ORBIT_MODEL` 使用自定义兼容接口。原生 Anthropic Messages 使用 `ANTHROPIC_MODEL` 与 `ANTHROPIC_API_KEY`。

**模型设置**　选择提供商和具体模型，可分别保存深度思考模式、强度和单次输出上限（256–16384 Token，默认 2048）。当前对局暂停后也能修改，继续运行时读取最新设置。自动模式下 DeepSeek V4 默认请求低强度。模型与平台支持的参数各异，强制思考的模型可能忽略或拒绝关闭请求。测试只调用选中的模型一次。新对局里的本地上限只影响 MLX。正文为空时记录平台返回的用量与结束原因，已收到的思考文本也会保存在本机对局数据库中。

**云端推理**　新局默认质量优先。保留模型的思考设置和单次输出上限，精简规则说明和重复指令。外交与军令分开提交，各国可根据当日来信决定行动。预算不足时暂停，不自动改用较低的思考强度。

省量模式需手动选择。纯云端每天每国合并一次外交和军令，普通来信次日回应，尚有指令位的正式报价接收方可当日追加一次确认。混合局及已开始的双阶段日延续原流程。省量请求关闭思考，单次最多 256 个输出 Token，报价确认最多 64，不自动调用云端纠错。均衡模式为外交关闭、军事低，极速全程关闭，深度为外交低、军事高。模型设置顶部可切换当前对局，正在结算时下一日生效。旧局默认跟随各模型设置。预设覆盖界面配置的云模型开关和强度，除省量外保留输出上限。

支持流式输出的兼容接口通过 SSE 返回思考文本。国徽下显示最新片段，点击查看全文。观众可通过全知视角查看这些记录。回放将各国思考按时间顺序压缩到每日播放时长，「用量」可导出 JSON。每条记录的 timing 数组按 [Unix 毫秒时间戳, 累计 Unicode 字符数] 记录采样点。

**云端并发**　新对局可设置 1–8 个并发请求，默认 8，旧存档也默认 8。同一阶段各国独立请求，可混用不同平台和模型。并发额度按整局共享，本地 MLX 可同时运行。平台限流时可在新局调低上限。失败后停止派发排队中的云端请求，等待已发请求完成并暂停结算。纯云端对局继续时复用当天已成功的请求。

**费用**　测试模型和开局会请求对应平台。对局默认剩余预算 10,000 云端 Token，暂停后可在模型设置中重设。发出一批请求前按每条提示的 UTF-8 字节数、128 个额外 Token 和输出上限之和预留，余额不足整批暂停。收到完整用量按实际输入输出扣减，用量缺失保留预扣。余额随存档持久化，本地模型和回放不扣减。平台计数和收费可能不同，应用内预算不能替代平台账单限额。测试模型不计入对局。关闭浏览器后比赛仍会运行，暂停阻止新的云端请求，已发送的请求仍可能产生费用。

### 本地推理（可选）

Apple Silicon Mac 可使用 MLX。同一个模型进程最多每批处理四国，各国的情报、上下文和记忆独立。

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements-mlx.txt
hf download mlx-community/Qwen3-1.7B-4bit --local-dir model
python server.py
```

模型权重需单独获取并遵循其许可。已有兼容的 Qwen3 1.7B MLX 权重时，设置 `ORBIT_MODEL_PATH` 指向包含 config.json、分词器和权重的目录。本地语法约束针对 Qwen3 分词器。

## 观战

- 2–8 国，9–129 个星系。旋转对称星区提供相同开局资源。每局首日由各国选择昵称、颜色和本地徽章。
- 滚轮缩放、右拖旋转、左拖平移。点击星系查看产出、补给和舰队。远景标注帝国国徽、模型和昵称，放大后显示星系名。点击疆域标签或国徽查看决策、科技与记忆。
- 每天先谈判再同时下令，支持私信、交易、结盟、背叛和定制舰船。单国或双边联盟连续三天控制至少三分之二的星系获胜。双人局仅单国可胜。星历从 2200.01.01 开始，一年 12 个月，每月 30 天，2200.02.01 起进入加时，持续僵局可判平。
- 「对局」切换历史档案和回放。「用量」按整局展示输入、输出和各帝国消耗。点击柱子筛选日期，点击帝国筛选参与者，展开调用查看模型、回复与耗时。旧存档可恢复已结算的调用，无法恢复当时未写入的失败记录。统计仅涵盖对局推理，平台未返回的用量标为缺失，以平台账单为准。

## 数据和网络

默认仅监听 127.0.0.1，端口由 `ORBIT_PORT` 指定。密钥保存在当前用户的 `~/.config/star-orbit/providers.json` 明文文件，可用 `ORBIT_PROFILES` 改路径。对局和模型回复保存在 `runs/matches.sqlite3`，可用 `ORBIT_DB` 改路径。请勿公开上述文件。云模型会收到本国的游戏信息和来信。

可选的 macOS 共享模式使用 `ORBIT_SHARE=1 python3 server.py` 和默认端口，适用于主机名为 macmini 的机器。通过同一账号的 Tailscale 访问 http://macmini:8770/ 可控制对局。局域网 http://macmini.local:8770/ 只读观战，包括密谈与模型输出。仅在可信网络使用，不要直接暴露给公网。

## 开发

```sh
python3 -m unittest discover -s checks
# 以下为可选测试，浏览器测试需要 Chrome
npm install --no-save playwright
node checks/providers.cjs
# 下列两项需要本地模型和已激活的 MLX 环境
python checks/smoke.py
node checks/limits.cjs
```

server.py 提供 HTTP 服务，brain.py 编排两个决策阶段，engine.py 与 orders.py 结算规则，archive.py 保存快照及调用记录。public/ 包含 Three.js 星图和观战界面。

MIT License · Three.js 的许可见 [three.LICENSE](public/three.LICENSE)。
