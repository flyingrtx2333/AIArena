// Usage: node ios/Tools/store_index.cjs <directory containing posters/render.json>
const fs = require('node:fs')
const path = require('node:path')
const {execFileSync} = require('node:child_process')
const assert = require('node:assert/strict')
const store = path.resolve(__dirname, '../Store')
const copy = require('../Store/posters/editions.json')
const translations = require('../Store/localizations.json')
const output = path.resolve(process.argv[2])
const manifest = require(path.join(output, 'posters/render.json'))
const display = new Intl.DisplayNames('zh-Hans', {type:'language', languageDisplay:'standard'})
const preferred = ['zh-Hans','zh-Hant','en-US','ja','ko','de-DE','fr-FR','es-ES']
const regions = {}
const labels = {'zh-Hans':'简体中文','zh-Hant':'繁体中文'}
const editions = {}
for (const code of new Set([...preferred, ...Object.keys(translations)])) {
  const key = Object.hasOwn(copy, code) ? code : code.split('-')[0]
  assert.ok(copy[key] && manifest[key]?.length === 4 && copy[key].length === 4, 'Missing posters for ' + code)
  labels[code] ??= display.of(code)
  regions[code] = key
  editions[key] ??= manifest[key].map(({file,title},i) => {
    const [label,expected] = copy[key][i]
    assert.equal(title,expected,'Stale poster ' + key + '/' + file)
    return {label,title,file}
  })
}

function archive(name, inputs, cwd = output) {
  const zip = path.join(output,name + '.zip')
  const temp = zip + '.tmp.zip'
  fs.rmSync(temp, {force:true})
  execFileSync('zip', ['-0','-q','-X',temp,...inputs], {cwd})
  fs.renameSync(temp,zip)
}

fs.mkdirSync(path.join(output,'packs'), {recursive:true})
fs.writeFileSync(path.join(output,'regions.json'),JSON.stringify(regions,null,2)+'\n')
const all = ['regions.json']
for (const [key,photos] of Object.entries(editions)) {
  const originals = photos.map(x => x.file)
  archive('packs/AI-Game-Night-' + key, originals, path.join(output,'posters',key))
  all.push(...originals.map(file => 'posters/' + key + '/' + file))
}
archive('AI-Game-Night-Posters',all)
const template = fs.readFileSync(path.join(store,'posters/gallery.html'),'utf8')
const data = JSON.stringify({labels,regions,editions}).replaceAll('<','\\u003c')
fs.copyFileSync(path.join(store,'../Arena/Assets.xcassets/AppIcon.appiconset/Icon.png'), path.join(output,'icon.png'))
fs.writeFileSync(path.join(output,'index.html'), template.replace('GALLERY_CONTENT',()=>data))
console.log(Object.keys(labels).length, 'locales,', all.length-1, 'posters')
