import assert from 'node:assert/strict'
import { test } from 'node:test'
import { castModels, family, randomLineup, roster } from '../public/games/mafia/cast.js'
import { reactionStyles } from '../public/games/mafia/reactions.js'

test('model replacements never take another seat’s nickname or reactions', () => {
  const original = {A:'openai|gpt-5', B:'gemini|gemini-2.5-flash'}
  const config = {models:original}
  assert.equal(castModels({config}),original)
  config.cast_models = original
  config.models = {...original, A:original.B}
  assert.deepEqual(roster(castModels({config})), {A:'GPT', B:'Gemini'})
  assert.deepEqual(reactionStyles(castModels({config})),reactionStyles(original))
  assert.equal(config.models.A,original.B)
})

test('Inkling keeps its own identity, including OpenRouter endpoint tags', async () => {
  const { matchModelBrand, brandSvg } = await import('../public/logos.js')
  for (const id of ['openrouter|thinkingmachines/inkling-2-mini', 'inkling', 'Thinking Machines Inkling',
                    'proxy|route:inkling-2-small:tee', 'thinkingmachines/inkling-small:batch']) {
    assert.equal(matchModelBrand(id), 'inkling')
    assert.equal(family(id), 'Inkling')
    assert.equal(reactionStyles({A:id}).A.family, 'Inkling')
  }
  assert.ok(brandSvg('inkling'))
  for (const id of ['twinkling', 'inklings', 'thinkingmachines/tinker']) assert.equal(matchModelBrand(id), '')
})

test('Muse shares Meta art while Solar keeps its own portrait and reactions', async () => {
  const { matchModelBrand, brandSvg } = await import('../public/logos.js')
  for (const [id, actor, name, style] of [
    ['meta/muse-ember-1.1','meta','Muse','Llama'],
    ['meta-llama/llama-4','meta','Llama','Llama'],
    ['upstage/solar-mini-4-5','solar','Solar','Solar'],
  ]) {
    for (const key of [id, id.split('/')[1], 'openrouter|' + id + ':free', 'fly|proxy:' + id.toUpperCase()]) {
      assert.equal(matchModelBrand(key), actor)
      assert.equal(family(key), name)
      assert.equal(reactionStyles({A:key}).A.family, style)
      assert.ok(brandSvg(actor))
    }
  }
  assert.equal(matchModelBrand('meta/museum'), '')
  assert.equal(matchModelBrand('upstage/solaris'), '')
})

test('MiMo keeps its identity across model gateways and router variants', () => {
  for (const key of ['小米', 'Xiaomi MiMo', 'openrouter|xiaomi/mimo-v2.6-flash:free', 'fly|workbuddy_4080:mimo-v2.6-pro']) {
    assert.equal(family(key), '小米')
    assert.equal(reactionStyles({A:key}).A.family, '小米')
  }
})

test('portrait copies get distinct styles without taking another original on the table', () => {
  const models = Object.fromEntries([...'ABCDEF'].map((s, i) => [s, i%2 ? 'gemini|models/gemini-3.5-flash-lite' : 'openai|gpt-6-luna']))
  const styles = reactionStyles(models)
  assert.deepEqual([...'ABCDEF'].map(s => styles[s].family), ['GPT','Gemini','豆包','MiniMax','Kimi','Grok'])
  assert.deepEqual(reactionStyles(Object.fromEntries(Object.entries(models).reverse())), styles)
  const mixed = reactionStyles({...models,G:'fly|doubao',H:'fly|hy4-flash'})
  assert.equal(new Set(Object.values(mixed)).size, 8)
  assert.equal(mixed.G.family, '豆包')
  assert.equal(mixed.H.family, '混元')
  const copies = Object.fromEntries([...'ABCDEFGHIJKL'].map(s => [s,'route|glm-5.4']))
  assert.equal(new Set(Object.values(reactionStyles(copies))).size, 12)
})

test('all twelve seats have unique names and resolve double-digit seat numbers', async () => {
  const { speakerText, localCast } = await import('../public/shared/model-names.js')
  assert.equal(new Set(localCast.slice(0,12)).size,12)
  for (const key of ['local','test|deepseek','test|gpt-5']) {
    const models = Object.fromEntries([...'ABCDEFGHIJKL'].map(s => [s,key]))
    const names = roster(models)
    assert.equal(new Set(Object.values(names).filter(Boolean)).size,12)
    assert.equal(speakerText(models)('I号、10号、十一号、L'),[names.I,names.J,names.K,names.L].join('、'))
    assert.equal(speakerText(models)('AI'), 'AI')
  }
})

const keys = [
  'fly|dashscope:deepseek-v4.1', 'fly|moonshot:kimi-k3', 'fly|tencent:HY4-flash',
  'fly|zhipu:GLM-5.4', 'openai|gpt-5', 'gemini|gemini-3.5', 'x|grok-4', 'fly|qwen3',
]
test('route prefixes and versions do not change spoken names', () => {
  assert.deepEqual(keys.map(family), ['蓝色大肥鱼','Kimi','混元四','智谱','GPT','Gemini','Grok','千问'])
  assert.equal(family('fly|tencent_tokenhub:deepseek-ai/DeepSeek-V3'), family(keys[0]))
  assert.equal(family('fly|dashscope:HY'), '混元')
  assert.equal(family('local|qwen3:8b'), '千问')
})
test('draw one model per family before repeats, exhaust IDs before reuse', () => {
  const pool = [...keys, 'fly|dashscope:glm-4.7', 'fly|tencent:deepseek-v3', 'other|gpt-4']
  for (let i = 0; i < 100; i++) {
    const draw = randomLineup(pool, 8)
    assert.equal(new Set(draw.map(family)).size, 8)
    assert.equal(new Set(draw.slice(0,6).map(family)).size, 6)
  }
  const limited = [keys[0], keys[3], 'other|glm-4.7']
  const draw = randomLineup(limited,8)
  assert.equal(new Set(draw.slice(0,3)).size,3)
  assert.equal(new Set(Object.values(roster(Object.fromEntries(draw.map((k,i) => ['ABCDEFGH'[i],k]))))).size,8)
  assert.deepEqual(randomLineup(['local'],6),[])
})

test('shared dialogue distinguishes exact model IDs, duplicate seats and old nicknames', async () => {
  const { speakerText, portraitDialogue } = await import('../public/shared/model-names.js')
  const models = { A: 'p|gpt-6-luna', B: 'google|models/gemini-3.5-flash-lite', C: keys[2], D: keys[0] }
  const speak = speakerText(models)
  assert.equal(speak('玩家A，B和HY4掩护DeepSeek！'), 'GPT，Gemini和混元四掩护蓝色大肥鱼！')
  assert.equal(speak('GPT-6 Luna、Gemini 3.5 Flash Lite、hy4 Flash、GLM-5.4、通义千问'), 'GPT、Gemini、混元四、智谱、千问')
  assert.equal(speak('混元和' + keys[0]), '混元四和蓝色大肥鱼')
  assert.equal(speakerText({ A: 'HY', B: 'HY4' })('混元和B'), '混元和混元四')
  const repeat = speakerText({ C: 'p|deepseek-v3', B: 'p|deepseek-v4', A: 'p|deepseek-v3' })
  assert.equal(repeat('ABC'), '蓝色大肥鱼、蓝色小肥鱼、蓝色胖头鱼')
  assert.equal(repeat('DeepSeek-V4和DeepSeek-V3'), '蓝色小肥鱼和蓝色大肥鱼')
  assert.equal(repeat(repeat('AC对B')), repeat('AC对B'))
  const match = { config: { models }, latest: 10 }
  const radio = portraitDialogue(match)
  assert.equal(radio('AI、API、A1、B2、1号方案、CD、B砖墙、防B'), 'AI、API、A1、B2、1号方案、CD、B砖墙、防Gemini')
  assert.equal(portraitDialogue(match, [{turn: 2, seat: 'A', model: 'p|glm-5.4'}], 2)('A攻B'), '智谱攻Gemini')
  assert.equal(radio('A攻B'), 'GPT攻Gemini')
  assert.equal(models.A, 'p|gpt-6-luna')
  assert.equal(portraitDialogue({config:{models:{A:'local', B:'local'}}})('A和B'), '蓝色大肥鱼和Claude')
})

test('route letters and legacy character names are resolved in their game context', async () => {
  const { tycoonDialogue } = await import('../public/games/tycoon/dialogue.js')
  const { textFor } = await import('../public/games/tiandao/dialogue.js')
  const team = { A: 'deepseek', B: 'openai' }
  const say = tycoonDialogue(['A', 'B'], team, { A: keys[2], B: keys[0] })
  assert.equal(say('A选方案B，付租给B'), '混元四选方案B，付租给蓝色大肥鱼')
  assert.equal(tycoonDialogue(['A', 'B'], team, null)('A付租给B'), '你付租给GPT')
  const actors = {
    A: { s: 'A', key: keys[0], alias: '听澜' },
    B: { s: 'B', key: keys[0], alias: '明焰' },
  }
  assert.equal(textFor('沈青崖和明焰', actors), '蓝色大肥鱼和蓝色小肥鱼')
})
