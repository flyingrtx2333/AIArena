// One transparent plate for three actors. Each row stores the source
// rectangles for closed, part, A, E, I, O, U and smiling speech, in pixels.
// Use the same registration for successive vowels to avoid double edges.
const rows = {
  xiaoyu:[0,[[88,163,102,17],[319,164,79,19],[527,135,85,69],[732,151,104,43],[942,158,115,34],[1183,131,63,77],[1412,154,33,32],[1589,148,109,43]]],
  xiaobai:[0,[[78,437,115,13],[313,438,88,15],[515,422,106,40],[722,431,117,29],[936,434,121,21],[1184,412,55,57],[1414,433,26,23],[1578,429,125,29]]],
  tangli:[0,[[88,715,101,18],[319,714,80,20],[528,686,84,69],[732,702,104,43],[942,709,115,33],[1183,682,64,76],[1412,705,33,32],[1588,699,109,43]]],
  qingshan:[1,[[48,201,139,13],[287,201,109,18],[515,168,88,76],[718,187,127,45],[935,192,136,31],[1188,163,71,87],[1427,193,33,31],[1595,188,143,43]]],
  aliya:[1,[[64,440,107,16],[295,438,91,19],[519,406,80,68],[725,425,113,47],[944,430,118,32],[1188,400,68,80],[1428,430,32,30],[1602,427,127,42]]],
  wutong:[1,[[76,688,84,13],[300,687,80,14],[525,662,69,53],[733,675,100,35],[949,680,104,25],[1192,658,56,61],[1432,680,24,23],[1614,679,100,29]]],
  nanxing:[2,[[67,150,141,23],[301,156,111,21],[512,129,118,77],[712,146,143,47],[928,144,154,46],[1174,128,80,83],[1410,160,36,28],[1581,137,140,53]]],
  moli:[2,[[101,438,70,8],[329,438,55,13],[537,417,64,50],[745,427,87,34],[956,431,88,24],[1190,409,48,58],[1415,435,24,20],[1603,428,88,30]]],
  shian:[2,[[66,717,141,11],[304,715,103,17],[518,685,102,72],[712,705,139,41],[927,710,148,30],[1178,681,70,82],[1410,716,36,27],[1581,705,138,35]]],
  zhixia:[3,[[82,160,105,17],[312,154,89,25],[523,125,88,82],[729,143,108,54],[937,151,122,40],[1176,126,71,83],[1413,151,28,33],[1582,141,125,49]]],
  mingchuan:[3,[[72,438,127,9],[310,434,94,16],[518,414,102,61],[725,426,116,40],[937,431,122,27],[1178,407,67,74],[1414,430,27,27],[1580,426,129,34]]],
  yuelan:[3,[[86,721,97,17],[313,720,86,19],[526,694,85,67],[731,710,103,43],[943,714,111,32],[1183,694,57,71],[1414,716,27,27],[1590,712,113,35]]],
}

// Register the mouth sprites once on load. Cell centres and ink bounds
// are fixed, so the shader can blend both drawings at one physical size.
export async function speechArt(name, assets) {
  const row = rows[name]
  if (!row) return null
  const [plate, boxes] = row
  const image = new Image()
  image.src = assets('faces/speech-' + plate + '.webp')
  try {
    await image.decode()
    if (image.naturalWidth !== 1774 || image.naturalHeight !== 887) throw new Error('Unexpected speech sheet size')
    const strip = document.createElement('canvas')
    strip.width = 8 * 160
    strip.height = 128
    const ctx = strip.getContext('2d')
    for (const [i,[x,y,w,h]] of boxes.entries()) {
      // Add a transparent gutter, including a few pixels of soft contour.
      ctx.drawImage(image, x-w/8, y-h/6, w*1.25, h*4/3, i*160, 0, 160, 128)
    }
    return strip
  } catch {
    console.warn('口型图集不可用，沿用表情原画', name)
    return null
  }
}
