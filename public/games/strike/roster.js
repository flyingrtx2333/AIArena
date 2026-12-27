// Each fighting style has a different quarter-circle punch and a distinct finisher.
export const styles = {
  nova: ['波动', '星环炮', '白夜崩星', '远距飞行道具，重拳版更快'],
  rush: ['疾袭', '闪步连拳', '流星骤雨', '突进多段，命中后可接升空技'],
  fang: ['擒拿', '降星投', '碎地天坠', '近身不可防，跳跃可避开'],
  veil: ['反击', '镜返', '万镜回廊', '架势反击近身攻击，怕投技'],
  arc: ['空战', '弦月挑', '天弧裂空', '前移上挑，浮空追击'],
  frost: ['牵制', '寒潮刃', '极光封锁', '贴地冰刃，需要蹲防'],
}
// Character, display name, discipline, costume palette, signature technique.
const entries = [
  ['openai', 'GPT', 'nova', '#c4aff4', '#fbf8ff', '天穹脉冲'],
  ['gemini', 'Gemini', 'rush', '#7565ff', '#fbb968', '双星穿梭'],
  ['zhipu', 'GLM', 'veil', '#2855b3', '#59e4ff', '天机逆转'],
  ['deepseek', 'DeepSeek', 'frost', '#397ceb', '#bff4ff', '深海断流'],
  ['claude', 'Claude', 'fang', '#c74b32', '#ffca84', '赤焰落星'],
  ['qwen', '千问', 'arc', '#7843ce', '#ffe380', '紫电凌空'],
  ['hunyuan', '混元', 'veil', '#169879', '#ffdc99', '翠影还击'],
  ['kimi', 'Kimi', 'nova', '#376ce9', '#f9ffff', '月蚀光轮'],
  ['grok', 'Grok', 'rush', '#c95719', '#ffc451', '耀斑十闪'],
  ['doubao', '豆包', 'arc', '#f6426d', '#ffebae', '绯樱回旋'],
  ['nvidia', 'NVIDIA', 'fang', '#44964c', '#bcff61', '重力超频'],
  ['meta', 'Meta', 'nova', '#277ad0', '#96fff5', '蓝焰暴流'],
  ['minimax', 'MiniMax', 'rush', '#ac337c', '#ffaad6', '幻影舞步'],
  ['mistral', 'Mistral', 'arc', '#eb6911', '#ffff89', '焚风绝鸣'],
  ['stepfun', '阶跃', 'veil', '#4268c6', '#aaffff', '逆时之门'],
  ['yi', '零一万物', 'frost', '#ac4574', '#ffdbee', '流萤破晓'],
  ['baichuan', '百川', 'fang', '#218999', '#a1fcdd', '沧海翻腾'],
  ['cohere', 'Cohere', 'frost', '#5751b3', '#81efee', '极夜冰轮'],
]
// Forward + light kick. The character-specific link sits between light and heavy attacks.
// name, pose, startup, reach, target height, damage per hit, stride, extra hit properties
export const arts = {
  openai: ['星轨双击', 'backfist', 7, 117, 144, 32, 2.9, { beats: [0, 6] }],
  gemini: ['猫步折返', 'wheel', 6, 135, 123, 31, 3.6, { beats: [0, 7] }],
  zhipu: ['定式截肘', 'elbow', 6, 106, 139, 64, 4.6, { inv: [2, 3] }],
  deepseek: ['潜流', 'lowKick', 7, 143, 32, 58, 3.1, { level: 'low', crouch: true }],
  claude: ['赤铁靠', 'shoulder', 9, 104, 124, 79, 5, { push: 3.4 }],
  qwen: ['踏云', 'heel', 11, 128, 119, 69, 3.3, { level: 'overhead' }],
  hunyuan: ['拂柳', 'backfist', 8, 119, 151, 65, 2.8, { inv: [3, 5] }],
  kimi: ['月轮', 'wheel', 9, 144, 132, 67, 2.1, {}],
  grok: ['碎岩膝', 'knee', 6, 98, 99, 66, 5.2, {}],
  doubao: ['跳糖三拍', 'kick', 6, 126, 105, 23, 2.2, { beats: [0, 5, 10] }],
  nvidia: ['过载', 'shoulder', 8, 106, 141, 39, 4, { beats: [0, 7] }],
  meta: ['交错步', 'elbow', 7, 103, 138, 36, 3.9, { beats: [0, 6] }],
  minimax: ['踏火鞭', 'heel', 12, 143, 110, 73, 2.7, { level: 'overhead' }],
  mistral: ['飓风摆', 'wheel', 9, 139, 132, 26, 2.6, { beats: [0, 6, 12] }],
  stepfun: ['折影', 'backfist', 5, 106, 157, 52, 2.4, { stun: 15 }],
  yi: ['落英', 'heel', 10, 121, 126, 61, 3.4, { level: 'overhead' }],
  baichuan: ['叠浪', 'knee', 8, 105, 106, 37, 4.4, { beats: [0, 6] }],
  cohere: ['冰棱', 'sweep', 10, 153, 26, 60, 1.5, { level: 'low', crouch: true }],
}
export const roster = entries.map(([id, name, style, cloth, light, finisher]) => ({
  id,
  name,
  style,
  cloth,
  light,
  finisher,
  art: arts[id][0],
}))
export const byId = Object.fromEntries(roster.map((c) => [c.id, c]))
export const keyNames = ['轻拳', '轻脚', '重拳', '重脚']
export const keys = [
  ['J', 'K', 'U', 'I', 'L', 'O'],
  ['1', '2', '4', '5', '3', '6'],
]

export function guide(char) {
  const [_, special, __, info] = styles[char.style]
  return [
    ['站立 / 下蹲 / 空中', 'J   K   U   I', '轻拳、轻脚、重拳、重脚'],
    ['连刺', 'J · J', '二段后可接重击'],
    [
      char.art,
      '→ K',
      '专属技 · ' +
        (arts[char.id][7].level === 'low'
          ? '下段'
          : arts[char.id][7].level === 'overhead'
            ? '破蹲防'
            : '可接重击'),
    ],
    ['破防锤', '→ U', '中段，破蹲防'],
    ['弹踢', '→ I', '前移踢，可取消'],
    ['撩空拳', '↓ U', '命中可跳跃取消，空中轻击接重击'],
    ['扫堂腿', '↓ I', '下段击倒'],
    ['背摔', '← / → U + I', '近身抓防，可用同键拆投'],
    ['吹飞击', 'U + I', '远距离击退，空中也可用'],
    [special, '↓ ↘ → J / U', info],
    ['升龙突', '→ ↓ ↘ J / U', '起手短暂无敌，可对空'],
    ['旋风腿', '↓ ↙ ← K / I', '多段横扫，轻版更快'],
    ['滑铲', '↓ ↘ → K / I', '低姿态滑行，穿过高波'],
    ['落星踢', '空中 ↓ K / I', '斜向下突进'],
    ['追风拳', '↓ ↙ ← J / U', '再按拳追加入身肘与收尾拳'],
    ['极限强化', 'U + K', '消耗一格气，短时增伤并可取消硬直'],
    [char.finisher, '↓ ↘ → ↓ ↘ → J / O', '消耗一格气，重击或必杀后接入'],
    ['闪避', 'L / J + K', '配合方向翻滚，防御中消耗一格气'],
    ['防守', '← / ↙', '站防或蹲防，接触前瞬间后拉可精准防御'],
    ['步法', '→ → / ← ←', '前冲、后撤，轻点跳跃为小跳'],
    ['受身', '倒地前 L', '浮空落地时快速翻身'],
  ]
}
