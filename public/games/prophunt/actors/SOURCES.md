# 人物资产

两款人物和贴图均由 Grab3D 以 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/legalcode) 发布。模型网页、随附许可及文件中 Armature 的 license 字段均标注 CC0。作者说明底模和纹理由 Meshy 辅助生成，后经 Blender 整理。

| 游戏文件 | 来源 | 原始文件 | 原始许可 |
| --- | --- | --- | --- |
| soldier-play.glb | [Soldier](https://grab3d.com/models/characters/soldier/) | [带骨骼 GLB](https://grab3d.com/dl/soldier-rigged/soldier-rigged.glb) | [抓取自 Grab3D](https://grab3d.com/dl/soldier/LICENSE.txt) · [本地副本](soldier.LICENSE.txt) |
| female-soldier-play.glb | [Female Soldier](https://grab3d.com/models/characters/female-soldier/) | [带骨骼 GLB](https://grab3d.com/dl/female-soldier-rigged/female-soldier-rigged.glb) | [抓取自 Grab3D](https://grab3d.com/dl/female-soldier/LICENSE.txt) · [本地副本](female-soldier.LICENSE.txt) |

使用 [meshoptimizer](https://github.com/zeux/meshoptimizer) 离线简化几何，保留 24 根骨骼、原始行走和奔跑动画，以及原有颜色、法线、金属度和粗糙度贴图。游戏文件分别含 100,000 和 99,998 个三角形。运行时用 Three.js 给队服分色，并在原骨骼上叠加转身、搬运、蹲伏和落地动作。

## 文件 SHA-256

| 文件 | 校验值 |
| --- | --- |
| soldier.glb 原始下载 | b1f32017868a6f951c21c45b84646696431e6b4c813d563af37944123f673a59 |
| female-soldier.glb 原始下载 | 8cda1f60e5aa056cd2fc35ba38c0707f1fed8b2982349d7c2c951c2e0d8e325f |
| soldier-play.glb | 1876e385b96cf56c7f22f1212a06c1afad23423e48181f2c2f3efbe6dab783ef |
| female-soldier-play.glb | f1d87b943f82918d67435d50f582a98c1bf812f98e2c7aad98adeca53a0a2d4e |
