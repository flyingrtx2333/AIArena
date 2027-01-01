# 清水河校园角色

以下 Mint 模型的原始页面均标为 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)。游戏自带转换后的资源，无需访问外站。人物姓名、性格和活动安排属于游戏设定。

每个角色保留原有服装、发型和配饰。转换时统一身高比例，按人物修正袖口和裤腿的连接位置，绑定 13 个关节，并生成远、近两级网格。行走按位移和腿长计算落脚位置。抱书或手持相机的角色保持持物姿势。模型没有表情骨骼。

| 资源编号 | 居民 | 原始模型及许可 |
|---|---|---|
| 1 | 云姐 | [chinese-woman-in-casual-clothes](https://mint.gg/free-3d-models/chinese-woman-in-casual-clothes) |
| 2 | 小禾 | [korean-woman-in-casual-clothes](https://mint.gg/free-3d-models/korean-woman-in-casual-clothes) |
| 3 | 阿岚 | [photographer-character](https://mint.gg/free-3d-models/photographer-character) |
| 4 | 春雨 | [woman-in-denim-overalls](https://mint.gg/free-3d-models/woman-in-denim-overalls) |
| 5 | 石青 | [korean-man-in-casual-clothes](https://mint.gg/free-3d-models/korean-man-in-casual-clothes) |
| 6 | 阿树 | [realistic-young-asian-man](https://mint.gg/free-3d-models/realistic-young-asian-man) |
| 7 | 陆叔 | [man-in-baseball-cap](https://mint.gg/free-3d-models/man-in-baseball-cap) |
| 8 | 小满 | [realistic-young-woman-in-hoodie](https://mint.gg/free-3d-models/realistic-young-woman-in-hoodie) |
| 9 | 麦子 | [woman-in-streetwear](https://mint.gg/free-3d-models/woman-in-streetwear) |
| 10 | 白露 | [woman-in-casual-clothes](https://mint.gg/free-3d-models/woman-in-casual-clothes) |
| 11 | 南星 | [man-in-varsity-jacket](https://mint.gg/free-3d-models/man-in-varsity-jacket) |
| 12 | 知夏 | [librarian-character](https://mint.gg/free-3d-models/librarian-character) |
| 13 | 陈伯 | [elderly-asian-man](https://mint.gg/free-3d-models/elderly-asian-man) |
| 14 | 冬青 | [woman-in-tracksuit](https://mint.gg/free-3d-models/woman-in-tracksuit) |
| 15 | 许宁 | [chinese-man-in-casual-clothes](https://mint.gg/free-3d-models/chinese-man-in-casual-clothes) |
| 16 | 阿茶 | [woman-in-sweater](https://mint.gg/free-3d-models/woman-in-sweater) |
| 17 | 小桥 | [student-with-backpack](https://mint.gg/free-3d-models/student-with-backpack) |
| 18 | 秋白 | [realistic-young-asian-woman](https://mint.gg/free-3d-models/realistic-young-asian-woman) |
| 19 | 丁一 | [realistic-young-man-in-hoodie](https://mint.gg/free-3d-models/realistic-young-man-in-hoodie) |
| 20 | 木棉 | [woman-in-leather-jacket](https://mint.gg/free-3d-models/woman-in-leather-jacket) |
| 21 | 江平 | [man-in-bomber-jacket](https://mint.gg/free-3d-models/man-in-bomber-jacket) |
| 22 | 海棠 | [woman-in-jeans](https://mint.gg/free-3d-models/woman-in-jeans) |
| 23 | 老陶 | [middle-aged-man](https://mint.gg/free-3d-models/middle-aged-man) |
| 24 | 星野 | [man-in-denim-jacket](https://mint.gg/free-3d-models/man-in-denim-jacket) |
| 25 | 阿音 | [woman-in-blazer-and-jeans](https://mint.gg/free-3d-models/woman-in-blazer-and-jeans) |

## 重新生成

[配置文件](../tools/windbell/students.json) 记录原始文件的 SHA-256、角色名和绑定参数。按列表顺序编号，资源对应 `public/games/windbell/student-编号.json`。远景数据汇总在 `student-cast.json`。原始 GLB 下载到 `.worktrees/windbell/sources/`，文件名采用来源页的末段加 `.glb`。转换程序只支持清单中的网格布局，更新源文件时需要复核服装轮廓和关节。

准备好 Node.js、cwebp 和原始文件后，从仓库根目录运行以下命令。结果写入临时目录中的 `output/`。

```sh
cd .worktrees/windbell/sources
npm install --no-save --prefix . meshoptimizer@1.3.0
node ../../../tools/windbell/prepare-students.mjs
```
