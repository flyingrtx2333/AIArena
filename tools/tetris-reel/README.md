# 俄罗斯方块双人短片渲染器

制作与投稿前必读[《游戏视频制作与发布手册》](../../docs/game-video-workflow.md)。

第 10 局是竖屏系列的参考剪辑。每局换剪辑单和录音，沿用同一份画面模板、音效和混音。项目根目录运行，依赖 Python 3.10+、NumPy、Node、Playwright、Chrome、FFmpeg、ffprobe 和本机字体 Avenir Next、Avenir Next Condensed、苹方。渲染只读本地存档，不调用云端模型。

## 版式

- 1080 × 1920，30 fps，48 kHz 立体声。开场和结算用大 Logo、单行完整型号、VS、角色、ROUND 和「俄罗斯方块」。不显示存档编号，不用台词当标题。
- 片头和结算使用 `names`，对局使用每一手的实际调用型号。读库时核对存档里的型号，允许调整大小写、空格和标点。渲染时逐帧检查双方名字是否同在一行、各自留在半屏内。
- `seriesRound` 表示车轮战场次，可用 `--series-round 2` 覆盖。局内只显示第几手，分数与型号分开。两席顺序始终对应存档。
- 角色动画、棋盘和声音分别来自游戏的 WebGL 角色、`stage.js`、`pieces.js` 和 `sound.js`。口型跟随干声包络，配乐和音效在有人说话时自动降低。

## V3 逐手思考栏

- 每手从第一帧显示双方决策，下一手整句切换。文字取自存档中的公开 `players[seat].plan`，最多十个字符。显示的是决策短句，不推测模型内部推理，不为视频重新请求模型。
- 用对局、手数和席位关联 `calls`。模型出错时明确显示「本地托管」及本地落点摘要，无法落子时显示「无合法落点」。不复用出局前一手的策略，不把接口错误、原始回复或私有日志写进视频。
- 中途换模型时，用 `modelLabels` 为中途型号设置完整显示名。主画面随每手切换，托管期间按左右报分。第 10 局右侧第 1–6、17–19 手由本地托管，第 7–16 手是 Gemini 4 Helium，第 20–33 手是 Gemini 3.5 Flash Lite。开场和结算保留最终阵容。
- 渲染器逐帧核对两席的文字与位置。用原始剪辑单和数据库导出一次即可将逐手记录保存在母版内。旧版母版未包含这些记录，升级时要从原始对局重新读取。

## V4 双人开场

1. 模板首帧为双人同框。完整型号和 Logo 在上，ROUND 在角色下方，底部是「俄罗斯方块」。看台欢呼和主持人报轮次直接起音。
2. 按席位报出两位选手的完整型号。报到的角色稍微靠前，另一位留在画面内。GPT 和 Gemini 挥手，其他角色保留点头和眨眼。渲染时逐帧检查双方是否各在自己的半屏。
3. 「比赛开始」后直接切到第一手。第 10 局开场由 14 秒缩至 6.4 秒，全片 31.4 秒。开场超过 7 秒会停止渲染，先收紧报幕停顿再导出。

`10.json` 的 `entrance.lines` 依次填写场次、左选手、右选手、开赛四段。`call` 分别对应场次字符串、两席完整型号和 `"start"`。换对手或场次时只需重录变化的段落，使用新文件名，更新对应的 `call`、`track`、`cut`。可选的 `skip` 是按时间排序的停顿区间列表，例如 `[[0.47, 0.74], [1.98, 2.21]]`。起止时间均使用源录音秒数，须在 `cut` 内，剪掉停顿后人声保持原速。录音标签自动校验，发音仍需试听。

第 10 局的报幕参数见 `announcer.json`。若要制作无报幕版本，删除原始剪辑单的 `entrance` 即可。

`entrance.py` 根据录音长度计算出场时刻。新一局从未展开的 `10.json` 开始，保留原来预留的 3 秒片头，对局和对白会自动顺延。复刻成片时直接用展开后的 `plan.json`。

## 做下一局

1. 复制 `10.json`，填写双人完赛存档的 `match`、`seed`、完整型号、`actors` 和场次。角色键见 `public/games/tetris/actors/cast.json`。
2. 将每条对白和解说单独保存为 48 kHz PCM16 WAV。默认音轨目录为 `evidence/reels/voices`，可用 `--assets` 指定本期目录。换录音时使用新文件名。
3. `segments` 每行依次是首手、末手、片内起始秒、每手动画秒数。按顺序覆盖全局，动画的 56% 处落地。说话时机在本手落地之后、下手落地之前。可延后下一段起点为对白留空。
4. `voices` 的 `at` 为片内起点，`track` 是 WAV 文件名去掉扩展名，`cut` 是录音起止秒。角色填 `turn`、`seat`，节选加 `excerpt`。解说填 `caption`。同步改 `poster`、`proofs`、`outro` 和整数秒 `duration`。
5. 每次换一个输出目录。先听干声，再看关键帧与混音，最后导出成片。只改混音参数可以加 `--remix`。换台词或声音需重新渲染口型。

```sh
edit=tools/tetris-reel/10.json
out=evidence/reels/10-v4
.venv/bin/python tools/tetris-reel/make.py "$edit" --out "$out" --audition
.venv/bin/python tools/tetris-reel/make.py "$edit" --out "$out" --proof
.venv/bin/python tools/tetris-reel/make.py "$edit" --out "$out"
```

## 保存母版

母版包含完整剪辑单、公开棋盘事件、实际用到的 WAV、全部可选角色和标志、渲染脚本、成片、封面及 SHA-256 清单。已有目录禁止覆盖。存档数据库、模型密钥、其他录音及服务设置不随母版复制。

```sh
master=evidence/reels/masters/tetris-v4
.venv/bin/python tools/tetris-reel/freeze.py "$master" --render evidence/reels/10-v4
.venv/bin/python tools/tetris-reel/freeze.py "$master"
.venv/bin/python "$master/tools/tetris-reel/make.py" "$master/plan.json" --out evidence/reels/repeat-v4
```

用母版的 `make.py` 制作新一场时传入新剪辑单，并通过 `--db runs/tetris.db --assets evidence/reels/voices` 指向新资料。这样以后游戏换皮、更新音效也不会改变这套模板。复刻旧片直接用母版内的 `plan.json` 和录音，无需对局数据库。跨机器或升级系统字体、浏览器、编码器后，画面或文件哈希可能变化，精确分发用归档的成片。

## 五轮连播

第 10–14 局依次对应 ROUND 01–05。剪辑单中的 `seriesRound` 决定报幕和角标，`winStreak` 表示本轮胜者的连胜数。连播时按存档中的获胜型号逐轮核对，换席位不影响计数。前四局保留原存档中的换模或本地托管标记。每个章节从两位角色同框的第一帧开始。

在项目根目录批量出片时，用空目录作为输出路径。各轮只合并 H.264 画面，声音使用 48 kHz 无损混音按帧拼接，最后统一编码为 AAC。已有的成片和素材包请单独保存。

```sh
dir=evidence/reels/series-new
for id in 10 11 12 13 14; do
  .venv/bin/python tools/tetris-reel/make.py "tools/tetris-reel/$id.json" --out "$dir/$id" || exit 1
done
.venv/bin/python tools/tetris-reel/series.py "$dir"/{10,11,12,13,14} \
  --out "$dir/AIArena-01-05.mp4" --archive "$dir/series.zip"
```

连播归档与成片分开存放，收录已展开的每轮 `rounds/NN.json`、录音、公共素材、渲染脚本和 SHA-256 清单。解压到已安装依赖的环境后，在解压目录运行以下命令。确保 Node 能找到 Playwright。无需数据库或生成语音的机器。

```sh
python3 tools/tetris-reel/series.py --out replay/AIArena-01-05.mp4
```
