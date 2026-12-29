// Source pixels. Joint ids match paintedPart in actor.vert. Xiaoyu's locks
// have their own drawing, so their pivots need registering on the portrait.
const rain = [
  // id, crop, attachment, subdivisions, pivot in drawing, scale
  [1,[242,489,523,1174],[425,578],7,32,[397,574],[.81,.83]],
  [2,[670,488,922,1082],[733,566],7,30,[764,589],[.85,.88]],
  [3,[207,302,313,490],[305,315],1,1,[261,333],[.8,.8]],
]
const cloak = 'M273 316 H339 V465 H272 Z '+
  'M268 596 L399 559 L454 556 L498 595 L609 642 L661 620 L715 550 L807 552 '+
  'L925 834 L925 1008 L733 1020 L526 1020 L510 1080 L275 1080 Z'

// Nanxing's two flying ribbons share a knot. Keep a little overlap there,
// separate their ends in the atlas, and put the shorter ribbon on top.
// The six cutouts reuse the original illustration, including its fine lines.
const ties = [
  // id, crop, attachment, subdivisions, packed origin, path
  [5,[42,312,369,605],[325,350],24,20,[339,0],
    'M45 601 V415 L132 397 L174 366 L242 359 L280 340 L295 321 L325 325 L341 316 L363 340 L340 365 L315 458 L127 599 Z'],
  [4,[84,259,351,402],[320,306],23,9,[0,0],
    'M88 397 V264 L278 265 L301 277 L343 277 L335 302 L347 318 Q327 336 292 323 L237 355 L179 350 L136 373 Z'],
  [6,[453,382,495,523],[474,396],3,16,[0,180],
    'M470 396 Q474 388 478 396 L476 413 L478 437 Q493 450 478 463 L478 472 Q484 484 481 513 Q474 516 465 512 Q464 488 471 473 L470 463 Q456 450 470 437 L472 412 Z'],
  [7,[316,817,402,1017],[375,829],6,20,[82,180],
    'M366 828 L383 828 Q403 849 378 865 L378 878 Q388 918 381 1004 Q361 1012 326 989 Q337 912 360 874 L360 863 Q346 847 366 828 Z'],
  [8,[480,847,549,1164],[510,863],5,28,[202,180],
    'M504 858 L515 858 L521 988 Q545 1006 523 1029 L524 1046 Q533 1061 539 1148 Q516 1159 488 1148 Q496 1071 505 1045 L505 1029 Q484 1012 504 988 Z'],
  [9,[503,843,565,997],[517,858],5,14,[307,324],
    'M510 859 L524 855 L539 915 Q569 932 546 955 Q562 975 540 988 Q514 989 524 956 Q510 938 522 916 Z'],
]
const ribbons = 'M40 258 L254 262 L302 279 L322 281 L314 310 L328 344 L317 410 L276 486 L129 605 L40 605 Z'
const ornaments = 'M455 389 H493 V525 H455 Z M363 829 L395 829 L405 1029 L319 1029 L319 926 Z '+
  'M498 868 L524 863 L533 882 L570 923 L563 1000 L555 1178 L478 1178 L491 990 Z'

function layer(width,height) {
  const canvas=document.createElement('canvas')
  canvas.width=width
  canvas.height=height
  return canvas.getContext('2d')
}

function cutTies(image) {
  const ctx=layer(672,512)
  for (const [, [l,t],,,, [x,y], path] of ties) {
    ctx.save()
    ctx.translate(x-l,y-t)
    ctx.clip(new Path2D(path))
    ctx.drawImage(image,0,0)
    ctx.restore()
  }
  return ctx.canvas
}

// Only repaint occluded areas. The face, expression registration and all
// outlines outside these patches stay on the original texture.
function composite(image,under,nanxing) {
  const ctx=layer(1086,1448)
  ctx.drawImage(image,0,0)
  if (nanxing) {
    ctx.save()
    ctx.clip(new Path2D(ribbons))
    ctx.clearRect(0,0,1086,1448)
    ctx.restore()
  }
  ctx.clip(new Path2D(nanxing ? ornaments : cloak))
  ctx.globalCompositeOperation='copy'
  ctx.drawImage(under,0,0)
  return ctx.canvas
}

export async function loadParts(name,assets,portrait) {
  if (name !== 'xiaoyu' && name !== 'nanxing') return null
  const nanxing=name==='nanxing'
  async function read(suffix) {
    const image = new Image()
    image.src = assets('faces/'+name+'-'+suffix+'.webp')
    await image.decode()
    return image
  }
  try {
    const [image,under,locks]=await Promise.all([portrait,read('under'),nanxing ? null : read('locks')])
    if ([image,under].some(art=>art.naturalWidth!==1086 || art.naturalHeight!==1448) ||
        (locks && (locks.naturalWidth!==1055 || locks.naturalHeight!==1491))) throw new Error('Unexpected layer size')
    return {body:composite(image,under,nanxing),locks:locks || cutTies(image)}
  } catch (error) {
    // A partially cached update must still show the complete original portrait.
    console.warn('分层素材不可用，保留完整立绘',name,error)
    return null
  }
}

// One indexed grid per piece packed into a single draw. Reuse the 10-float
// portrait layout with the pivot and relative position replacing skin weights.
export function partMesh(name,height,attachment) {
  if (name!=='nanxing' && name!=='xiaoyu') return null
  const nanxing=name==='nanxing'
  const [width,h]=nanxing ? [672,512] : [1055,1491]
  const vertices=[], indices=[]
  const scale=height/1448
  for (const [id,[l,t,r,b],pivot,cols,rows,origin,fit] of nanxing ? ties : rain) {
    const [x,y]=pivot
    const [u,v]=nanxing ? pivot : origin
    const [sx,sy]=nanxing ? [1,1] : fit
    const [dx,dy]=nanxing ? origin : [l,t]
    const pin=[x*scale,y*scale]
    const binding=attachment(...pin,id>=7)
    const stride=cols+1
    for(let j=0;j<=rows;j++) for(let i=0;i<=cols;i++){
      const ax=(r-l)*i/cols, ay=(b-t)*j/rows
      // Measure along the cloth, so the two edges of a diagonal ribbon
      // reach a fold together, even on the sharp return near the knot.
      const along=u-l-ax, down=ay+t-v
      const progress=id===5 ? (along*258+down*230)/(258**2+230**2)
        : id===4 ? along/(u-l) : down/(b-v)
      const k=vertices.length/10
      vertices.push((ax+dx)/width,(ay+dy)/h,...pin,(ax+l-u)*sx*scale,(ay+t-v)*sy*scale,
        ...binding,Math.max(0,Math.min(1,progress)),id)
      if(i<cols && j<rows) indices.push(k,k+1,k+stride,k+stride,k+1,k+stride+1)
    }
  }
  return {vertices:new Float32Array(vertices),indices:new Uint16Array(indices)}
}
