const assert = require('node:assert/strict')
const { test } = require('node:test')
const { marketCue, synth, sampleRate } = require('../public/games/wallstreet/effects.js')

const mine = {alive:true, equity:100000}
const news = {turn:0, phase:'news', mine, log:[]}
const trade = {...news, turn:1, phase:'trade', log:[{kind:'news',seat:'B'}]}
const close = {...news,turn:2,log:trade.log}
const after = (...rows) => ({...close,log:[...trade.log,...rows]})

test('refresh, polls and skipped turns produce no old announcements', () => {
  for (const [prev,next] of [[null,trade],[news,news],[trade,trade],[news,close],[trade,null],[close,trade]]) {
    assert.equal(marketCue(prev,next,'A'), undefined)
  }
})

test('only incoming private messages get the private cue', () => {
  assert.equal(marketCue(news,trade,'A'),'wire')
  const dm = {...trade,log:[...trade.log,{kind:'dm',seat:'B',to:'A'}]}
  assert.equal(marketCue(news,dm,'A'),'message')
  assert.equal(marketCue(news,dm,'B'),'wire')
})

test('fills and liquidation cues belong to the human seat', () => {
  const fill = {kind:'fill',seat:'A',qty:4}
  const forced = {kind:'liquidation',seat:'A'}
  assert.equal(marketCue(trade,after(fill),'A'),'buy')
  assert.equal(marketCue(trade,after({...fill,qty:-10}),'A'),'sell')
  assert.equal(marketCue(trade,after(fill,forced),'A'),'margin')
  assert.equal(marketCue(trade,after(fill,forced),'B'),'settle')
  assert.equal(marketCue(trade,{...after(forced),mine:{alive:false}},'A'),'bust')
  assert.equal(marketCue(trade,{...after(forced),turn:24,result:'收盘',mine:{alive:false}},'A'),'bust')
})

test('the close supersedes incidental fills, including shared first place', () => {
  const end = {...close,result:'收盘',players:{A:mine,B:mine}}
  assert.equal(marketCue(trade,end,'A'),'win')
  assert.equal(marketCue(trade,{...end,players:{A:mine,B:{equity:101000}}},'A'),'close')
  assert.equal(marketCue(end,end,'A'),undefined)
})

test('all cues are bounded and decay into silence', () => {
  for (const name of ['tap','select','submit','message','wire','buy','sell','margin','settle','bust','win','close']) {
    const pcm = synth(name)
    const peak = pcm.reduce((top,x) => Math.max(top,Math.abs(x)),0)
    assert.ok(peak>.09 && peak<.8 && pcm.length < sampleRate*2, name)
    assert.ok(Math.abs(pcm.at(-1)) < .001, name)
  }
})
