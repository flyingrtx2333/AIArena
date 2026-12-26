import assert from 'node:assert/strict'
import { test } from 'node:test'
import { family, randomLineup, roster } from '../public/games/mafia/cast.js'

const keys = [
  'fly|dashscope:deepseek-v4.1', 'fly|moonshot:kimi-k3', 'fly|tencent:HY4-flash',
  'fly|zhipu:GLM-5.4', 'openai|gpt-5', 'gemini|gemini-3.5', 'x|grok-4', 'fly|qwen3',
]
test('route prefixes and versions do not change spoken names', () => {
  assert.deepEqual(keys.map(family), ['蓝色大肥鱼','Kimi','混元','智谱','GPT','Gemini','Grok','千问'])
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
  assert.deepEqual(randomLineup([],6),Array(6).fill('local'))
})
