# App Store 海报

在项目根目录使用 macOS、Chrome、Playwright 和系统自带的 zip 生成。原生截图和导出文件放在构建目录，避免将玩家信息或大图提交进仓库。

准备 1320 × 2868 的 iPhone 竖屏 PNG，分别以 `zh-Hans--` 和 `en--` 开头，每种语言各 6 张。只截取公开对局或本地练习，检查画面中是否包含账号、私聊或未公开的对局信息。

| 文件名后缀 | 页面 |
| --- | --- |
| `directory.png` | 全部游戏 |
| `council7.png` | 狼人杀发言 |
| `army8.png` | 四国军棋对局 |
| `bubble.png` | 泡岛突围操作 |
| `starorbit.png` | 星海博弈回放 |
| `ranks.png` | 战绩榜 |

```sh
node ios/Tools/store_gallery.cjs build/AppStore-1.0-21/screens .worktrees/store-preview/posters
node ios/Tools/store_index.cjs .worktrees/store-preview
open .worktrees/store-preview/index.html
```

`editions.json` 按上表的顺序保存每张海报的栏目名和标题。简繁中文使用简中界面，其他地区使用英文界面。生成器先按完整地区代码匹配文案，再按语言代码匹配。预览页支持按地区切换、对照、左右键翻页和下载。全量压缩包内的 `regions.json` 标明各地区使用的图片目录。

只重绘某组时，在第一条命令后追加 `zh-Hans`、`en` 等文案键，再运行第二条命令更新索引和下载包。这些命令只生成本地文件，不会上传到 App Store Connect。
