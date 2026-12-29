// Landmarks are in the portrait's design coordinates. Eye corners, lid extrema,
// iris centre/radius and brow, then mouth centre, half span and rise. The last
// pair of splines follow the left/right locks from the crown to their free tips.
// Sheet anchors are the near eye, far eye and lip seam, in a 250.8px cell.
// Each pair of coordinates has its own horizontal and vertical sampling scale.
// Lash heights relative to the corner line for closed near/far eyes and a wink.
const rigs = {
  xiaoyu: {
    lashFit:[4,3.2,1.1],
    sheet:[[91,103,3.31,3.22],[216,87,2.71,2.95],[174,187,3.7,3.62]],
    expressionFit:[.95,.91,1.04,.82], smileFit:[1.5,.26,.42],
    left:[110.4,135,106,103,98.7,111.6,122,104.8,7.3,6.9,85], right:[157,176.4,104.3,98.4,94.7,107.2,165,100.8,6.1,6.9,81.7],
    mouth:[151,133.3,7,-.91], jaw:[139,102,41,51], shoulders:[133,161,259], skin:[1,.868,.822],
    hair:[.16,.386,.437], tips:[155,164], energy:1.15,
    wisps:[[82,38,60,58,53,90,36,76],[58,82,23,95,32,141,76,106],[169,25,207,54,232,118,194,133]],
  },
  xiaobai: {
    lashFit:[2.3,2.6,0],
    sheet:[[93,78,3.56,3.35],[207,102,3.8,3.36],[143,196,3.7,3.8]],
    expressionFit:[.824,.578,.74,.77], smileFit:[2.3,.04,.25],
    left:[125.3,146.5,82.6,87.7,81.3,88.1,134.7,84.5,5.35,4.4,74.5], right:[164.1,180.2,91.3,89.4,87.6,93.8,171.6,90.1,4.8,4.1,81],
    mouth:[149.8,119.5,10.1,1.25], jaw:[142,88,41.5,52], shoulders:[136,154,245], skin:[.992,.841,.77],
    hair:[.76,.72,.81], tips:[158,114], energy:.84,
    glasses:[[139.4,91.2,13,12.55],[174,96.4,12.1,10.5]],
    wisps:[[110,27,90,11,74,44,69,64],[164,20,182,7,205,30,201,43],[175,42,219,67,211,95,192,82]],
  },
  tangli: {
    lashFit:[5.8,2.9,0],
    sheet:[[89,100,3.53,3.24],[214,87,2.83,3.06],[166,191,3.45,3.54]],
    expressionFit:[1.01,1.03,.82,1.14], smileFit:[-1.8,.62,.39],
    left:[128.6,153.8,106.5,107.7,102.4,113,139.6,107.3,7.1,6.3,91], right:[172,191.6,107.5,100.4,98.6,109.8,180,104.4,5.8,6,88],
    mouth:[164.5,134.5,7.15,-.6], jaw:[154,104,41,50], shoulders:[142,176,264], skin:[1,.868,.836],
    hair:[.54,.165,.208], tips:[297,174], energy:1.18, pony:true,
    wisps:[[83,19,39,34,7,86,17,117],[34,157,9,185,-19,218,38,235],[77,224,107,268,42,322,27,286],[174,28,220,57,223,124,200,137]],
  },
  qingshan: {
    lashFit:[1.5,2.9,2],
    sheet:[[113,85,3.73,3.59],[219,105,3.83,3.52],[154,193,3.63,3.8]],
    expressionFit:[.852,.578,.81,.96], smileFit:[1.1,.94,.34],
    left:[137.3,154,73.3,77.8,72.6,77.6,144.3,74.8,4.1,3.55,67.8], right:[169.7,182.8,80.5,81.4,78.6,83.2,174.5,80.5,3.9,3.5,73.3],
    mouth:[156.8,106.3,11.5,1.6], jaw:[145,78,41,50], shoulders:[134,147,220], skin:[.96,.729,.516],
    hair:[.184,.183,.102], tips:[127,104], energy:.99,
    wisps:[[107,30,76,41,84,66,71,50],[108,51,66,88,120,84,94,112],[157,19,182,-11,203,40,185,61]],
  },
  aliya: {
    lashFit:[5.3,4.2,1.8],
    sheet:[[84,99,3.11,3.03],[207,80,3.4,3.08],[166,182,3.61,3.67]],
    expressionFit:[1.07,.87,1.14,.96], smileFit:[1.35,.31,.46],
    left:[110.6,137.2,107.2,105.9,101.5,112,123,106.5,7.4,6.1,90], right:[159.2,176.4,104.2,96.2,94.9,106,166.6,100.3,6.1,6.6,84],
    mouth:[152.5,134.8,7.9,-1.27], jaw:[141,104,42,52], shoulders:[134,179,265], skin:[.86,.557,.398],
    hair:[.314,.17,.13], tips:[196,352], energy:1.14, cap:true, braid:true, braidSide:1,
    wisps:[[54,114,106,137,9,152,44,174],[192,53,238,111,185,151,202,158],[197,163,223,162,258,215,214,221],[209,290,240,315,184,322,201,352]],
  },
  wutong: {
    lashFit:[5.6,3.3,1.1],
    sheet:[[89,90,3.5,3.28],[205,80,3.37,3.15],[166,181,3.54,3.5]],
    expressionFit:[.98,.87,.97,.87], smileFit:[-.6,.09,.52],
    left:[118.8,142.1,98.3,99.2,95.1,103.6,128.7,98.4,6.4,5.6,85.6], right:[160.3,177.2,97.6,91.8,90.8,100.1,166,95,5.1,5.7,82.6],
    mouth:[154,125.8,6.4,-.85], jaw:[143,96,40,49], shoulders:[133,173,245], skin:[.995,.868,.821],
    hair:[.283,.13,.306], tips:[351,188], energy:.87, braid:true,
    drape:[[100,108,106,351,19,18]],
    wisps:[[87,91,46,128,108,155,77,172],[164,31,226,69,210,130,177,105],[185,91,201,146,135,162,176,191]],
  },
  nanxing: {
    lashFit:[1.7,3.5,1.4],
    sheet:[[124,94,3.99,3.85],[223,116,3.25,3.61],[161,191,3.7,4]],
    expressionFit:[.867,.624,.89,.92], smileFit:[2.2,.58,.43],
    left:[134.7,151.5,78.6,83.8,79.2,83.5,141.1,80.6,4.1,3.7,72.7], right:[166.7,180.1,88.2,87.2,85,89.8,172,87.4,3.8,3.4,79.5],
    mouth:[154.6,110.1,10.2,1.64], jaw:[147,85,37,45], shoulders:[137,154,231], skin:[.957,.68,.499],
    hair:[.156,.15,.267], tips:[143,105], energy:1.11, cap:true,
    wisps:[[98,55,62,80,105,121,102,122],[135,19,90,6,99,56,74,37],[164,26,208,4,191,66,215,61]],
  },
  moli: {
    lashFit:[5.9,3.4,0.4],
    sheet:[[106,101,2.86,2.72],[217,86,3.05,2.74],[178,178,3.4,3.5]],
    expressionFit:[.96,.91,.98,.91], smileFit:[-.4,.02,.38],
    left:[124.5,147.6,99.9,98.2,94.2,105.1,134.8,98.8,6.9,6.8,83], right:[169.5,187.4,98.3,92.3,90,101.5,176.3,95.4,6.25,6.8,80.1],
    mouth:[161.7,127.4,7,-.67], jaw:[147,96,42,50], shoulders:[137,167,252], skin:[1,.865,.805],
    hair:[.69,.765,.596], tips:[349,349], energy:.89,
    drape:[[113,63,104,261,12,18],[186,196,215,229,10,253]],
    wisps:[[126,63,81,84,37,136,64,123],[79,143,21,174,103,217,39,210],[74,166,16,172,-5,227,59,218],[186,66,255,123,175,106,214,145],[194,184,282,192,224,266,253,266]],
  },
  shian: {
    lashFit:[2.8,3.6,1.2],
    sheet:[[101,97,3.5,3.36],[212,116,3.26,3.4],[142,199,3.42,3.67]],
    expressionFit:[.798,.59,.74,1], smileFit:[1.8,.33,.33],
    left:[130.7,151.2,84,90.2,84.5,90.5,140.1,87,4.99,4.3,79], right:[169.1,185.8,94.2,92.8,91.5,97.2,175.4,94.1,4.8,4,87.2],
    mouth:[155,121.8,11.1,1.46], jaw:[144,89,43,55], shoulders:[134,163,247], skin:[.937,.658,.455],
    hair:[.115,.122,.265], tips:[131,113], energy:.94, cap:true,
    wisps:[[121,28,89,5,98,53,73,47],[191,49,210,54,209,100,220,83],[127,65,78,86,120,122,99,122]],
  },
  zhixia: {
    lashFit:[5.7,3.8,-1.2],
    sheet:[[103,104,3.06,3.05],[217,93,2.87,2.84],[177,180,3.49,3.37]],
    expressionFit:[1.03,.99,1.07,1.04], smileFit:[-1.6,.28,.51],
    left:[119,143.3,103.1,102,96.8,108.7,129.8,102.6,7.2,6.9,84.6], right:[162.3,180.5,102,96.5,93.9,105,169.1,99.3,5.9,6.6,82.6],
    mouth:[156.9,128.5,7,-.7], jaw:[142,100,42,48], shoulders:[134,164,238], skin:[1,.861,.812],
    hair:[.93,.49,.525], tips:[152,149], energy:1.17, cap:true,
    wisps:[[100,56,74,94,29,105,63,128],[86,123,111,175,70,129,80,121],[173,41,202,23,224,88,194,65],[186,75,250,131,183,92,206,128]],
  },
  mingchuan: {
    lashFit:[2.6,3.5,1.1],
    sheet:[[108,81,3.7,3.67],[209,101,3.65,3.52],[145,191,3.68,3.76]],
    expressionFit:[.76,.512,.72,.82], smileFit:[2.25,.76,.24],
    left:[132.5,149.4,68.6,73.2,68.1,72.7,140,70.1,3.8,3.5,62.6], right:[163.2,177.6,76.1,75.3,73.6,77.7,168.9,75.5,3.6,3.1,69.4],
    mouth:[151.4,102.3,10.35,1.16], jaw:[140,72,41,51], shoulders:[131,135,224], skin:[.668,.41,.304],
    hair:[.64,.57,.65], tips:[106,63], energy:1, braid:true,
    wisps:[[107,9,76,17,77,53,87,61],[135,7,157,-7,168,9,174,17],[174,30,185,38,207,57,191,68]],
  },
  yuelan: {
    lashFit:[5.4,5.3,4.5],
    sheet:[[93,85,3.27,3.12],[220,77,2.84,2.85],[169,177,3.3,3.3]],
    expressionFit:[.94,.9,.98,.83], smileFit:[-.45,.03,.31],
    left:[126.4,151,92.5,93.5,89.4,99.4,138.5,92.4,7.2,7.3,78.5], right:[172.1,191.4,93.1,86,86.1,97,179.2,91.1,5.8,6.8,76],
    mouth:[164,123.1,6.9,-.61], jaw:[151,92,41,51], shoulders:[135,158,251], skin:[.998,.883,.848],
    hair:[.194,.145,.35], tips:[351,345], energy:.86,
    drape:[[127,158,132,310,12,39],[195,207,229,295,11,240]],
    wisps:[[105,34,40,79,86,134,61,154],[87,149,77,201,-24,256,24,289],[177,31,205,39,238,117,204,114],[199,134,207,191,280,234,255,274]],
  },
}

export const hasRig = key => Object.hasOwn(rigs, key)
export const rigNames = Object.keys(rigs)
const ramp = (a,b,v) => {
  const t = Math.max(0, Math.min(1, (v-a)/(b-a)))
  return t*t*(3-2*t)
}

// Skin the continuous neck between skull and clavicles. Free hair is weighted
// down its own guide, so the braid and ponytail can pass the shoulder line.
function weights(rig,x,y) {
  const [cx,cy,rx,ry] = rig.jaw
  const [mid,coat] = rig.shoulders
  const dx = x-cx
  const side = dx<0 ? 0 : 1
  const end = rig.tips[side]
  const jaw = cy+ry*Math.sqrt(Math.max(.02,1-(dx/(rx*1.16))**2))
  const skull = 1-ramp(jaw-4,jaw+38,y)
  let free = ramp(rx-6,rx+28,Math.abs(dx))
  // Follow the front lock from the collar to its tip. The sleeve between
  // that lock and the hair behind the shoulder moves with the arm.
  const drape = rig.drape?.[side]
  if (drape) {
    const [start,bend,finish,tipY,radius,outer] = drape
    const t = ramp(coat,tipY,y)
    const center = start*(1-t)**2 + 2*bend*t*(1-t) + finish*t*t
    const front = (1-ramp(radius*.36,radius+13,Math.abs(x-center))) * (1-ramp(tipY-15,tipY+9,y))
    const back = ramp(-19,19,(side ? 1 : -1)*(x-outer))
    free += (Math.max(front,back)-free)*ramp(coat-30,coat+35,y)
  }
  free *= 1-ramp(end-8,end+15,y)
  const hanging = side===(rig.braidSide ?? 0) && (rig.pony || rig.braid)
  const root = rig.pony && side===0 ? 58 : cy-73
  const tip = ramp(root,end,y)
  const locks = free*tip*(hanging?1.08:.88)
  const crown = (1-ramp(10,cy-33,y))*(rig.cap ? .08 : .6)
  const sleeve = ramp(coat-12,coat+61,y)*ramp(37,118,Math.abs(x-mid))
  return [Math.max(skull,free*(1-tip*.69)),locks,crown,sleeve*(1-free)]
}

// A second vertex stream builds tapered, bent flyaway ribbons. They share
// hair root positions but have their own lengths, curl, depth and tip drag.
export function publicRig(key,width,height,n) {
  const rig = rigs[key]
  // The drawn faces have individual smile width, jaw travel, cheek lift
  // and brow tension. A smile adds a leading corner, tooth exposure and
  // eyelid arch. Lens ellipses keep the spectacle rims stationary.
  const {jaw,mouth,hair,shoulders,energy,expressionFit} = rig
  // Keep the full resolution for close-ups. Only convert mesh coordinates
  // to the 354-unit stage, independently of the texture pixel density.
  width *= 354 / height
  height = 354
  const curve = ([l,r,a,b,h,d,x,y,w,v,br]) => [[l,r,a,b].map(k=>k*3),[3*h,3*d,3*br,rig.glasses ? .38 : .68],[x*3,y*3,w*3,v*3]]
  const [nearEdge,nearCurve,nearIris]=curve(rig.left)
  const [farEdge,farCurve,farIris]=curve(rig.right)
  const vertices=[]
  for(let j=0;j<=n;j++) for(let i=0;i<=n;i++){
    const x=i/n*width,y=j/n*height
    vertices.push(i/n,j/n,...weights(rig,x,y),0,0,0,0)
  }
  const start=vertices.length/10
  const steps=25
  for(const [index,points] of rig.wisps.entries()){
    const at=(t,axis)=> (1-t)**3*points[axis]+3*(1-t)**2*t*points[axis+2]+3*(1-t)*t*t*points[axis+4]+t**3*points[axis+6]
    for(let j=0;j<=steps;j++){
      const t=j/steps,x=at(t,0),y=at(t,1)
      const dx=at(t+.001,0)-x,dy=at(t+.001,1)-y
      const radius=(1.2-.87*t)/Math.hypot(dx,dy)
      for(const side of [-1,1]) vertices.push(x/width,y/height,...weights(rig,x,y),-dy*radius*side,dx*radius*side,t,index+1)
    }
  }
  const [inkNear,inkFar,inkLip] = rig.sheet
  return {energy, index:rigNames.indexOf(key), start, count:rig.wisps.length, length:2*(steps+1), vertices:new Float32Array(vertices),
    uniforms:{lashFit:rig.lashFit,inkNear,inkFar,inkLip,nearEdge,nearCurve,nearIris,farEdge,farCurve,farIris, lips:mouth.map(x=>x*3),
      expressionFit, smileFit:rig.smileFit, nearLens:rig.glasses?.[0] ?? [0,0,1,1], farLens:rig.glasses?.[1] ?? [0,0,1,1],
      tint:rig.skin, hairTone:hair, jaw, shouldersFit:[...shoulders,rig.glasses?1:0], sizeFit:[width,height,1.92,3]}}
}
