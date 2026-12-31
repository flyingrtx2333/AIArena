# AI 躲猫猫

游戏大厅的「全部游戏」和「动作」分类均展示 AI 躲猫猫。游客和普通账号看到「敬请期待」，访问旧链接会返回大厅。站长可进入 [测试页面](/games/prophunt) 观战、接管队员或导入本地回放。四个角色由浏览器模拟，不访问模型服务，不进入积分榜。

石泉小镇是原创山城街区，东西拱门均可通行，钟楼街有 1.68 米高差。建筑和台阶使用简化碰撞体，百叶窗、挂花和晾衣绳不参与命中判定。室内和远景不开放。前 8 秒搜捕方无视野，误射扣 12 点体力。每名躲藏者被命中两次即出局。对局限时 60 秒，支持同图换边。默认回放为本地策略对局，种子 166。

- 躲藏方使用 WASD 移动、空格跳跃、Q 或数字 1–6 变身、F 锁定。
- 搜捕方使用鼠标左键标记、右键瞄准、R 换弹。
- H 隐藏观战面板，Esc 恢复。选择「钟楼街」「东拱廊」「洗衣巷」查看固定机位。桌面默认自动画质，帧率持续偏低时会降低渲染分辨率，稳定后逐步恢复。右上角可切换流畅、精细和超清。流畅模式关闭路面实时反射与屏幕空间后处理，超清最高 3840 × 2160。

比赛以每秒 30 次固定步长更新。真人操作与回放都在显示帧之间插值，命中、变身、锁定和计时使用原始对局状态。

## 验证

在本地测试目录启动 Arena 并指定测试端口。以下命令从仓库根目录执行。第一条命令在两个独立 QuickJS 沙盒中运行样例策略，每图两局，换边后重置双方记忆。回放仅由浏览器读取 JSON，不在页面中执行外部策略。

```sh
.venv/bin/python tools/prophunt/duel.py
.venv/bin/python -m unittest -q checks.test_prophunt
cd tools/prophunt
node --test checks/game.test.mjs
ARENA_ORIGIN=http://127.0.0.1:18945 ARENA_TEST_OWNER_FILE="$ORBIT_OWNER_FILE" node --test checks/browser.cjs
```

浏览器测试使用一次性本地测试服。启动时指定独立的 `ORBIT_DB` 和全新的 `ORBIT_OWNER_FILE` 绝对路径，测试进程沿用相同的 `ORBIT_OWNER_FILE`。测试会初始化该临时站长账号。

## 依赖与授权

复用主站 Three.js r180。使用仓库根目录的 three 0.180.0 和 tools/web 的 esbuild，执行 `node tools/web/prophunt-addons.cjs` 可重新生成附加模块。GLB 内嵌贴图直接从二进制解码，保持主站既有内容安全策略。反射相机的斜近裁剪面参考 Three.js Reflector，见 [MIT 许可](../public/three.LICENSE)。

[小镇](../public/games/prophunt/town/CREDITS.md)、[市集](../public/games/prophunt/city/CREDITS.md)、[仓库](../public/games/prophunt/hangar/SOURCES.md)、[货架](../public/games/prophunt/stock/CREDITS.md)、[材质](../public/games/prophunt/props/SOURCES.md) 和 [人物](../public/games/prophunt/actors/SOURCES.md) 见各自来源清单。人物原作者标注制作时使用过 AI 辅助。
