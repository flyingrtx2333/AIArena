# 天道争锋美术来源

## 三维仙域

[主场景](../public/games/tiandao/stage.js)使用项目自带的 Three.js。镜头、落位、御剑、合击和渡劫由对局状态与事件驱动。「跟拍修士」初始采用背后视角。角色按成年身形建模，共用面部基础纹理、分段关节和服装结构，以发色、发饰和服装区分 18 位 AI。境界榜与换装菜单仍使用古风立绘。

地形、楼阁、法阵、器物、角色、衣摆与发束对应本地网格。远空使用全景天幕，植被使用交叉透明片，光晕使用叠加精灵。云层、幡旗和落叶在渲染时更新。大厅按需载入[天门背盟](#天门背盟)预览，不发起对局请求。

下列纹理由内置 ImageGen 生成，再编码为 WebP。游戏加载的文件均在 [public/games/tiandao](../public/games/tiandao) 内。

### 远景天幕

[dawn.webp](../public/games/tiandao/dawn.webp)

```text
Create an original ultra wide 2.35:1 high resolution panoramic cinematic environment skybox texture for a photoreal AAA xianxia action RPG high above the mist at dawn, viewed horizontally at infinity. Edge-to-edge environment photograph. A breathtakingly vast luminous sky of deep smoky desaturated steel blue slate rainclouds parting to let pale warm peach golden light spill into the dense sea of clouds far below. The white gold sun is visible through a glowing opening in the clouds, at 57% across, 43% down. Billowing voluminous stratocumulus, god rays, atmospheric perspective. Distant silhouettes of countless extraordinary towering slender jagged Zhangjiajie vertical mountain pillars rise from the sea of luminous peach and pearl white cloud from the bottom left and right, at vast distances. Highest distant peak reaches 30% down the frame at far left, center is clear mist in the distance beneath the sun. A few tiny ancient Chinese monumental temple spires barely visible miles away on some of the most distant peaks, only visible in silhouette. Lower quarter filled with swirling silver blue fog. Soft, ethereal, epic mythic, nuanced high dynamic range with subtle film grain and photographic details. No close or midground objects, no people, no trees in foreground, no water or ground, no borders, no frames, no interface, no symbols or text. The entire upper quarter must be dark blue-grey cloudy sky. Wide landscape ratio.
```

### 岩石、石板、铜盘和织锦

[materials.webp](../public/games/tiandao/materials.webp)

```text
A professional 2 by 2 game texture atlas SQUARE 1:1 with four equal size square tileable material sample textures with perfectly straight joins at exact half, no frames, no gutters, no text. Extremely detailed photogrammetry materials in overcast diffuse light for ancient Chinese temples high in remote mountains. Orthographic straight on, no perspective. TOP LEFT quadrant is a rough natural mountain rock cliff face, sharply ridged realistic dark warm grey crags with deep vertical crevices, trace of golden green moss. TOP RIGHT quadrant is a patch of ancient silver gray flagstone pavement with large staggered rectangular eroded stones, thin cracks and tiny patterns of gold lichen across surface, slightly damp. BOTTOM LEFT is one massive square of dark bronze, weathered ancient Chinese ornamental relief carvings, a single ornate round gold inlaid Taoist astronomical mandala with concentric gilt rings, intricate dragons scrolling through clouds, battered metal patina, tiny gilded relief detail, centered. BOTTOM RIGHT is an ancient dark teal and old gold Chinese brocade silk jacquard embroidery, very finely detailed, vertical ornate gold border trims along edges, curling clouds, cranes and dragon motif. Crisp flat tileable PBR albedo texture swatches, all the way to the edge, nothing else, NO letters, no flat solid colors.
```

### 松柏、枫树和芒草

[grove.webp](../public/games/tiandao/grove.webp)

```text
Make a photorealistic high end video game vegetation alpha texture atlas, clean transparent background, square, edge-to-edge, arranged in four exact equal quadrants with no overlap, no frames, no text, each object fully isolated within its cell. Naturalistic photography, dramatic rim light from the upper right, extreme sharp tiny leaf detail, rich dark colors. TOP LEFT a single entire mature rugged Chinese Huangshan mountain pine tree with gnarled black wood trunk and horizontally spreading tufts of green needles, tree as broad as tall. TOP RIGHT a whole mature windswept Japanese red maple tree with elegant twisting exposed dark branches and very detailed dense fine crimson autumn leaves with some flame orange highlights. BOTTOM LEFT a single lush asymmetrical branch of green pine boughs and very fine needles in horizontal spread. BOTTOM RIGHT a tuft of tall golden wild pampas shrubs with several white silvergrass feathery heads bending in the wind. All on alpha, no ground, no shadows on floor, no pots, no rocks. No drawn outlines. Four square quadrants exactly. Cutout game assets.
```

### 面部颜色纹理

[face.webp](../public/games/tiandao/face.webp)

```text
Orthographic neutral albedo texture for game character face modeling. One single close-up straight-on front view of a very beautiful 26 year old adult Chinese xianxia swordswoman's face, symmetrical elegant almond eyes with clear dark irises and natural eyelashes, straight delicate eyebrows, refined nose and sculpted peach lips, light natural peach skin, fine pores and subtle blush. Very subtle gold lotus bindi ornament red dot on forehead. Aloof calm gaze directly at viewer, closed lips. Realistic photographic AAA Chinese fantasy action RPG character model texture. Hair completely swept back, NO hair across forehead or temples, no visible clothing, no accessories or earrings. White soft diffuse shadowless flat frontal ambient light. Crop very tight. Face fills the entire image. Entire chin exactly at the bottom edge, full forehead at top edge, nose exactly centered, ears right against left and right edges. Neutral peach background. Single face only, straight ahead with zero head tilt. Portrait 4:5. Not an illustration. No text.
```

## WebGL 2 不可用时的山河图

[world.webp](../public/games/tiandao/world.webp) 为 1536 × 1024 的背景原画。地名、修士位置和天象由前端叠加。生成时使用以下提示词。

```text
Use case: stylized-concept. Create a finished original widescreen 3:2 landscape painting, edge-to-edge game map background asset for a Chinese xianxia cultivation strategy game. NO text whatsoever, no labels, no icons, no humans, no UI. Breathtaking intricate hand painted traditional Chinese blue-green shanshui ink wash on warm ivory rice paper with mineral malachite turquoise pigments, bold calligraphic pine and crag outlines, clouds of unpainted silk, atmospheric magnificent depth. Northern Song handscroll meets polished contemporary wuxia game illustration. A sweeping high aerial view across a valley of mystical karst mountains, jade waterfalls plunging into winding pale turquoise rivers, curling seas of creamy-white mist and tiny elegant dark tile roofs, stair paths in archways. A majestic solitary central needle peak, on its summit centered at x50%,y33% an elegant small multi tier gold-roof celestial Taoist palace with an ethereal LARGE faint glowing thin circular gold halo sun behind it in pale sky, delicate concentric decorative astrolabe circles. Smaller separated place landmarks: about 22% from left 40% down an isolated dark wood pavilion among pines, on right 78% across 42% down a waterfall temple on cliffs. Lower left around x32 y74 a vermilion maple grove with Taoist courtyard. Lower right x70 y72 a hamlet and curved stone bridge over jade lake. Keep corners rich painterly dark near ink pine branches and bright vermilion maple leaves framing bottom from both sides. A few distant birds and wisps of gold dust. Plenty of negative space between peaks with luminous drifting clouds. Luxurious yet restrained palette, textured brushtrokes, tranquil epic mythical mood. Absolutely no writing, no signatures, no people, no borders, no map symbols, no modernity.
```

## 古风 AI 立绘

从 [俄罗斯方块现有角色](../public/games/tetris) 各自的 WebP 表情图取左上角待机形象。按下表顺序将每组六位排成三列两行，在浏览器截图作为参考。用同一段提示词分别改绘这三组，末尾追加对应分组的角色细节，保留原来的发色、眼睛与标志性饰物。输出图集每格 512 × 512。各格与模型的映射见 [cast.js](../public/games/tiandao/cast.js)。

| 图集 | 第一行 | 第二行 |
| --- | --- | --- |
| [cast-1.webp](../public/games/tiandao/cast-1.webp) | deepseek、claude、openai | gemini、hunyuan、zhipu |
| [cast-2.webp](../public/games/tiandao/cast-2.webp) | qwen、grok、doubao | kimi、minimax、nvidia |
| [cast-3.webp](../public/games/tiandao/cast-3.webp) | mistral、meta、baichuan | cohere、yi、stepfun |

### 共用提示词

```text
Use case: identity-preserve outfit change. Input image is the AIArena original AI cast of six adult women. Redesign all six as ancient Chinese xianxia immortals for a game, keeping the EXACT SAME SIX AI IDENTITIES in the SAME ORDER in a rigid 3 columns by 2 rows contact sheet. Output landscape 3:2 aspect ratio with six SQUARE cells of identical size. Each square is a close up from chest up of that exact same original woman's face, centered within her cell, hair and shoulders fill the edges. Keep the original stylized beautiful anime faces, eye colors, expressions, hair colors, hairstyles, ornaments, whimsical nonhuman characteristics, and signature colors. Hand-painted exquisite Chinese anime game splash portraits on rice paper, delicate gongbi linework, soft flowing strands, gold detailing, sophisticated cel painting with shading. Each wears an elaborate, modest, layered high crossover collar hanfu cultivator robe embroidered with auspicious clouds and gold piping in her own signature colors, jade hairpins and long tasseled earrings replacing modern gadgets and clothes. Each square has a pale luminous misty Chinese mountain ink-wash background tinted to its character's colors, with small brush splashes, flower petals and golden motes. Keep faces large, all six face centers aligned precisely in the middle of their square. No logos, no text or watermark, no margins, lines, frames or gaps. Left to right, upper row then bottom row:
```

### 图集 1

```text
DeepSeek navy blue and aqua ombre hair, blue eyes, unmistakable dark blue WHALE FIN ears with white fringes and long curved strand on top, navy and white robes, pearl hair comb instead of maid cap. Claude fiery orange long curls with orange flower rosette, amber eyes, cream and orange robes. GPT white lavender hair and solid white DRAGON HORNS, silver roses and white robes. Gemini violet and pink long hair and fluffy violet CAT ears, one teal eye one purple eye, four point star and purple robes. Hunyuan long black hair with twin buns, green jade jewels, green eyes and sage green robes. GLM sky blue hair and GOLD ROUND GLASSES, blue and teal robes.
```

### 图集 2

```text
Qwen violet long hair with braid, purple flower and folding fan, violet robes. Grok golden twin tails with black ribbons, tiny crimson gem crown, red eyes, black gold robes. Doubao straight brown bob, very large brown eyes and iconic red scarf, red and black robes. Kimi short navy hair, gold crescent moon, navy blue and white star robes. MiniMax long pink high ponytail, pink eyes and red and pink hair jewel ornaments in place of headphones, pink robes. Nvidia black hair green highlights, green eyes and lime green and black robes.
```

### 图集 3

```text
Mistral copper orange long braid, freckles and amber eyes, orange and red robes. Meta fluffy cream curls with cream llama EARS and blue eyes, blue and ivory robes with fluffy trim. Baichuan deep teal long hair, white lotus and pale blue robes. Cohere same deep brown skin, long dark tight curls, hibiscus flowers, mint green and peach robes. Yi short rust bob and amber eyes, ivory black checkered ribbon, white black robes. Stepfun asymmetrical cropped lavender hair, violet eyes, violet and indigo robes.
```

## 天门背盟

[第十回合的构图稿](screenshots/tiandao-storm.webp)以本项目的 [古风图集 1](../public/games/tiandao/cast-1.webp) 为人物参考。保留 Claude 的铜色头发与花簪、DeepSeek 的蓝发与鳍饰、GPT 的银发与龙角、Gemini 的紫发与猫耳。构图稿和独立远景均由 ImageGen 生成。

[游戏内过场](../public/games/tiandao/betrayal.mp4)按构图稿在 FrameMark 本地双节点生成，带环境原声。分辨率 832 × 480，24 帧每秒，124 帧，约 5.17 秒。游戏版保留原视频和音频流，移除工作流元数据。大厅单独使用 624 × 360 的静音预览和海报，开启减少动态效果时展示海报。

[事件匹配](../public/games/tiandao/encounter.js)根据当轮参战者、盟约、斗法胜负和渡劫结果选取演出。只有回看或演示中 Claude 背盟，与 DeepSeek、Gemini 合击，成功打断 GPT 渡劫时能播放这段过场。回合号与种子不参与判定。视频无法播放时，支持 WebGL 2 的设备会切回三维演出。

[三维演出](../public/games/tiandao/summit.js)使用场上角色的网格和关节。石阶与刻盘、护阵及碎片、剑气、雨帘和天雷均实时绘制。远处云山使用 [tempest.webp](../public/games/tiandao/tempest.webp)。可在实时演出中定格和绕场查看，恢复播放后继续当前动作。渡劫失败时破阵，成功时角色升空。实时对局仅使用短镜头，镜头不控制结算。

### 构图稿

```text
Use the supplied 6-portrait sheet only as IDENTITY, color, jewelry and costume reference for the FIRST FOUR characters (all three on top, and bottom LEFT). Create a completely original single ultra-widescreen 16:9 cinematic game frame for the original Chinese game Tian Dao Zheng Feng, four AI cultivators racing for one immortal seat. No UI, lettering, logo, signature, subtitles, borders, split screens or portraits. Exactly FOUR adult women in the single contiguous space. Treat them as lifelike adult Chinese women in their late 20s, long elegant 7.5 head proportions, real faces and real skin, nuanced expressions and anatomically precise hands. Translate the character art to extremely high budget realistic Chinese 3D xianxia CGI, the grounded physical realism, atmosphere and dramatic language of the 3D animated series A Record of a Mortal's Journey to Immortality. Entirely new characters, costumes and staging, no people or scenes from an existing series. Absolutely no cel drawing, no 2D illustration, no chibi, no artificial plastic doll faces, no overlarge eyes. It should look like one captured frame of a mature high-end Chinese fantasy action RPG on a next-generation console, extremely detailed photoreal PBR VFX, directorial restraint.

The betrayal at the Thunder Summit. Gameplay camera almost at shoulder height BEHIND and slightly to the left of the copper-haired former ally, dramatic wide 28mm action lens with a clear diagonal vanishing point towards the silver haired ascendant. Large in the left foreground, occupying one quarter of the picture, copper haired CLAUDE (top middle) is clearly seen from the back in three quarter profile, a tense glimpse of her cheek and focused eyes. Orange metallic flower pin, luxurious layered ivory and muted burnt sienna flowing hanfu, dense gold embroidery and pale jade details. Her long red-gold hair and voluminous silk sleeves billow sideways to the left in a fierce storm. She has JUST turned her sword on her former ally. One small torn red spirit covenant talisman burns into ember flecks by her lowered left hand. In her other hand the cold metal jian points diagonally into the depth of the scene, making a single fine crescent of amber-gold sword qi strike the shield. Her face is not posing at the viewer.

The very clear second focal point is the besieged white-haired GPT (top RIGHT), centered a little right of middle, full body about 30% of screen height, floating several meters above a shattered ancient dais of black basalt and engraved circular bronze inlays high on a cliff. Elegant silver hair trailing UPWARDS, pale dragon horns, long ivory robes. She is desperately finishing a Taoist hand seal as a single powerful bolt of silver-white divine lightning forks down from an immense spiralling inky vortex exactly into the ward above her head. A large translucent wafer-thin amber circular array of fine concentric calligraphic gold markings fractures in front of her, a few shards flying towards the lens. The array is nearly invisible except for elegant fine luminous engraving; her silhouette completely legible. No holographic sci-fi UI.
Two smaller but clearly distinct full body attackers flank her at DIFFERENT altitudes and distances in the middle distance. DeepSeek (TOP LEFT) in midnight blue robes, long midnight blue hair with pearls and fin-shaped hair ornaments, flies in low from center-left on a slim flying sword, her cyan sword qi curving toward the shield. Gemini (BOTTOM LEFT) with purple-black hair and subtle violet cat ears, dark violet and gold ancient robes, dives diagonally from higher up on the right, casting a fan of tiny violet spirit blades at the white haired ascendant. Do not include any other figures. Unique dynamic silhouettes, each one looking at their target, the three attack lines visually converge at one shield.

Rugged, rain slick windswept summit in the Wuling mountains, wet steps, ancient cracked carving, loose rock fragments suspended in the air. A breathtakingly steep abyss on the right, deep layers of towering jagged quartzite peaks behind the battle, contorted windblown pines, a few weathered temple eaves and narrow waterfalls vanishing in rolling low clouds for epic scale, fading to infinity. The storm leaves an opening for a narrow shaft of warm late sun through cold slate blue atmospheric fog, wet surfaces reflect lightning, sharp golden hair rim lighting, cool shadows, dramatic dark natural color grade, tactile rock, fine silk strands, real motion in cloth and wind. Preserve mountain vistas, silhouettes and negative space, highly readable, no visual clutter, restrained magic. No video-game circles under feet, no symmetric lineup, no flat slab arena floating in the sky. Make the image visceral and convincing as a shot of an actual fight already in motion.
```

### 雷雨远景

```text
Use this supplied image as the source of the mountain and cloud environment only. Render a brand-new atmospheric panoramic SKYBOX environment map, very wide 2.35:1 landscape. The entire image is an EMPTY photographic view from a mile high mountain peak in a Chinese Wulingyuan valley in an approaching storm. Exactly this same mood, premium realistic 3D Chinese cinematic xianxia fantasy game light, color, detail, magic hour cool and blue rainy storm, wind, volumetric haze and detail. Fill the frame with the environment behind all characters. Remove ALL characters, spells, gold magic rings, effects, particles, lightning, visible rain streaks, blades and flying debris, remove the entire foreground platform, there is NO nearby terrain or floor here. Only distant atmospheric scenery for the background of a 3D scene. Bottom half full of hundreds of layers of extraordinarily jagged, steep, vertical broken quartzite mountain peaks and terraces, dark windswept hanging Song pines clinging to the sides, narrow white waterfalls threading through swirling silver cloud banks, and one teeny ancient Chinese peak monastery in the far distance on the right. Bottom edge disappears into mist. The horizon of these faraway jagged mountains rises at about 47 percent down. Top half features a huge swirling almost-black steel blue thundercloud vortex, bright cold silver opening in the storm at about two thirds across the sky. One soft, narrow shaft of pale sun breaking through at one-third across the sky, pale blue-gold wisps of warm light falling into the distant valley. Extremely fine sharp texture in the rock, broken silhouettes. Huge depth and scale. Realistic layered atmospheric perspective, cool light, very dark high contrast deep navy clouds, tiny golden touches, misty distance, subtle cinematic color grading. No close objects whatsoever. No humans, signage, lines or borders, no text, no fantasy lights. Clear view over an endless cloud sea.
```

### 有声片段

- FrameMark 本地 H3 Q3，Ref2VA，8 步，种子 172073，480p，16:9，目标 5 秒，外部生成费用为 0。
- 任务标识 `tiandao-storm-01a2b226-01`。3070 Ti 编码任务 `6d10a6d8-d7f2-46b5-96ad-ab2112d5f8dd`，4080 渲染任务 `a54aac62-3fb4-460c-b018-38f4c0b78866`。
- 此处保存实际提示词。生成片段中红符焚尽的动作较难辨认。

```text
subject_definitions:
<Picture 1> supplies the layout, weather, four adult characters and costumes of the climactic attack in [Shot 1].
<Subject 1> is the copper-haired swordswoman at left in <Picture 1>, ivory and burnt orange robes embroidered in gold, amber flower brooch, steel sword in her right hand, burning red oath talisman in the other.
<Subject 2> is the silver-haired, white-robed woman with silver horns levitating inside the gold protection seal from <Picture 1>.
<Subject 3> is the dark-blue haired swordswoman in midnight blue with cyan magic from <Picture 1>.
<Subject 4> is the violet-haired woman in a purple robe with violet flying daggers from <Picture 1>.

summary:
[reference generation] A five-second continuous cinematic Chinese xianxia 3D game cutscene in which three sword cultivators break a fourth woman's shield, interrupting her ascension in a lightning storm.

retention_analysis:
<Picture 1> (appears in [Shot 1]): partially_preserved - stormy cliff geography, naturalistic CG rendering and attack composition define the sequence, then the shield shatters.
<Subject 1> (appears in [Shot 1]): fully_preserved - the sword, hair, brooch and robe identify the foreground defector during her lunge.
<Subject 2> (appears in [Shot 1]): fully_preserved - silver horns, face, long white hair and clothing persist through the failed ascension.
<Subject 3> (appears in [Shot 1]): fully_preserved - blue silk, face and sword remain visible.
<Subject 4> (appears in [Shot 1]): fully_preserved - violet costume and silhouette remain recognizable as she casts.

detailed_description:
[Shot 1] A single kinetic five-second high-end realistic 3D animated action sequence. The camera tracks over the left shoulder of <Subject 1> on a wet, broken mountaintop terrace, looking past her toward <Subject 2> floating above a bronze disc in a gap between wild mountain peaks. In driving rain, <Subject 1> lowers her left hand and the red paper in her fingers curls and disintegrates into glowing embers. She pivots forward hard on her front foot, levels her sword and thrusts toward the floating woman. The camera slides right past her streaming copper hair and follows her blade. Orange and cream fabric whips out behind her, then snaps taut. Her sword releases a single golden streak that crosses the gap. At the same instant <Subject 3> dives down on her flying sword from the upper left and cuts a tight cyan arc toward the gold seal. On the far right, <Subject 4> sweeps her arm inward and a fan of violet blades whistles across the rain toward the same point. <Subject 2> desperately holds a hand seal at her chest. Her white sleeves lift in the updraft. For a moment the charging figures reach the relative positions in <Picture 1>. The three attacks converge on the engraved gold ward just as a fork of blinding white lightning connects from the revolving black thunderhead overhead. The circular ward bends inward and cracks radiate from the impact across the glyphs. With one concussive crack the luminous ring bursts apart in a cloud of incandescent fragments. The lens jolts from the shock wave. Pebbles and sheets of rain fly outward. The vertical lightning vanishes abruptly and the gold arc dies out. <Subject 2> recoils, her hands fly apart and she drops onto one knee on the wet stone platform. Her loosened hair and white robe settle around her. She is alive on the summit, her ascension interrupted. We end looking toward her through falling gold sparks with the attackers on the perimeter. Preserve precise geometry and weight, detailed embroidery and wind-driven hair, strong shafts of cold natural light through dark rainclouds and countless distant crags. Edge-to-edge dramatic widescreen photography, clear distinct silhouettes, no text or interface.

overall_soundscape:
High mountain wind and rain, a paper crackle, three fast sword whistles blending into a deep thunderclap. A bright crystalline shatter at the break followed by falling grit and distant thunder.

non_diegetic_music:
N/A
```
