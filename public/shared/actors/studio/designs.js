// Appearance only. All profiles share one face topology and hand rig.
// Hair, tips, iris, coat, trim, gem, hair length, optional cut.
const profiles = {
  deepseek: [0x425ba9, 0x66cefc, 0x276bcc, 0x213669, 0xfaf6ff, 0x3699f9, 3.68],
  openai: [0xe2dff9, 0xbfa3e7, 0x54bbec, 0xf2ecff, 0xc3b6ec, 0x80d9ff, 3.94],
  claude: [0xe97839, 0xffb254, 0xd47713, 0xffeacb, 0x462637, 0xffae1a, 3.22],
  gemini: [0x686dd0, 0xf793d4, 0x10cccf, 0x403071, 0xece3fe, 0x31caf5, 3.7],
  hunyuan: [0x433044, 0x745568, 0x18ad8a, 0xe9fff4, 0x388579, 0x56efbd, 3.42],
  qwen: [0x8770dc, 0xada9ff, 0x8565db, 0xeee5ff, 0x7348c4, 0xa86af0, 3.5],
  grok: [0xfab352, 0xffdf96, 0xec293c, 0x282033, 0xf8eef3, 0xfa244a, 3.5, 'twin'],
  zhipu: [0x8fbaed, 0xe1f3ff, 0x3b95d1, 0x273051, 0xf2fbff, 0x23c9e9, 3.08],
  kimi: [0x23325b, 0x43548c, 0x7068ca, 0x162859, 0xeceeff, 0x9888ff, 1.25, 'bob'],
  doubao: [0x513531, 0x865242, 0x854021, 0x22212a, 0xda2638, 0xff5753, 1.12, 'bob'],
  inkling: [0x152338, 0x68d9cf, 0x159f9f, 0x143449, 0xb53e27, 0x1ee1dc, 1.16, 'bob'],
  solar: [0x633e65, 0xd897cf, 0xffb544, 0x422b51, 0xffcd80, 0xfbb56e, 1.34, 'bob'],
  mimo: [0xa3471e, 0xffa445, 0xd57b1a, 0xfff3df, 0xff7720, 0xffad27, 1.19, 'bob'],
  mistral: [0xae482b, 0xe97b36, 0xc96915, 0x7e4030, 0xffedc8, 0xffb135, 1.88, 'braid'],
  nvidia: [0x222535, 0x95de1d, 0x95dc29, 0x85d435, 0x161b2f, 0xb3ff41, 3.25, 'pony'],
  minimax: [0xdb3e7a, 0xff9daa, 0xe8377c, 0xfdf5fc, 0xf23662, 0xff6285, 3.03, 'pony'],
  meta: [0xefe1c4, 0xfff6e7, 0x337ede, 0xf6eee0, 0x2c64ac, 0x419ff4, 1.56, 'bob'],
  baichuan: [0x197c87, 0x71dfd8, 0x14939a, 0xeffcfb, 0x1898a1, 0x51e2d5, 3.67],
  cohere: [0x392636, 0x8a5145, 0x9e5835, 0x88b09b, 0xfd9875, 0xff8650, 2.83, 'curl'],
  yi: [0xac5037, 0xff9556, 0xc3681c, 0xfff2da, 0x282431, 0xf98630, 1.23, 'bob'],
  stepfun: [0xbbaae2, 0xe3dafe, 0x8351df, 0x40335e, 0xd3d9fc, 0x9a6afa, 1.17, 'bob'],
}

export function design(id) {
  if (!Object.hasOwn(profiles, id)) throw new Error('Missing studio profile: ' + id)
  const [hair, tip, iris, coat, trim, gem, length, cut = 'long'] = profiles[id]
  return {
    id,
    hair,
    tip,
    iris,
    coat,
    trim,
    gem,
    length,
    cut,
    skin: id === 'cohere' ? 0xab6653 : 0xffe0cf,
    rightEye: id === 'gemini' ? 0xb154eb : iris,
  }
}
export const gold = 0xffcb6b,
  white = 0xfff7f2
export function jewel(m, x, y, z, r, color) {
  m.ball(gold, x, y, z, r, r * 1.22, r * 0.52)
  m.ball(color, x, y, z + 0.022, r * 0.8, r, r * 0.6)
  m.ball(white, x - r * 0.27, y + r * 0.48, z + 0.024 + r * 0.49, r * 0.19, r * 0.23, r * 0.09)
}
export function bow(m, x, y, z, r, color) {
  for (const s of [-1, 1]) {
    m.ball(color, x + s * r * 0.79, y + r * 0.16, z, r * 0.8, r * 0.52, r * 0.33, s * 0.35)
    m.path(
      color,
      [
        [x, y, z],
        [x + s * 0.66 * r, y - 0.56 * r, z - 0.02],
        [x + s * 0.85 * r, y - r * 1.23, z + 0.036],
      ],
      r * 0.27,
      { depth: 0.28 },
    )
  }
  m.ball(color, x, y, z + 0.06, r * 0.4, r * 0.42, r * 0.3)
}
