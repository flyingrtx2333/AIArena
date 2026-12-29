// Rest curves in the same 354-unit frame as the painted portraits.
// Each card has a root, two handles, a free end and a half-width. The back
// silhouette and the locks crossing the shoulders have different draw orders.
const hair = {
  xiaoyu: {
    ends:[.58,.83,.8],
    back:[[84,53,38,79,25,133,64,150,9],[183,54,217,86,222,129,181,150,9]],
    front:[[71,53,54,76,62,119,32,111,4.5],[173,39,210,75,182,110,211,127,5],
      [98,121,154,181,53,215,100,258,6],[181,117,150,181,251,197,192,239,5.2]],
  },
  xiaobai: {
    ends:[.94,.91,.99],
    back:[[108,31,61,42,89,79,76,94,6],[163,34,202,24,197,61,213,60,6]],
    front:[[113,32,77,31,97,72,63,69,6],[175,28,198,45,185,79,209,87,4],
      [99,115,86,133,111,154,86,172,3.5]],
  },
  tangli: {
    ends:[.84,.26,.27],
    back:[[89,64,20,84,81,227,5,272,22],[64,100,-7,183,72,255,26,307,16],
      [182,53,246,92,189,151,229,176,6]],
    front:[[80,63,21,115,72,169,17,213,7],[46,144,-11,218,111,218,54,290,8],
      [195,83,234,114,174,163,211,190,3.6]],
  },
  qingshan: {
    ends:[.26,.26,.14],
    back:[[119,19,86,16,94,58,72,64,7],[177,24,200,23,191,74,207,76,6]],
    front:[[111,25,92,33,93,57,70,49,5],[183,28,213,39,188,66,213,69,4],
      [109,130,97,142,119,155,98,161,2.8]],
  },
  aliya: {
    ends:[.44,.225,.13],
    back:[[85,73,23,108,82,157,35,191,15],[171,63,241,105,189,152,236,181,15]],
    front:[[91,67,42,103,102,143,48,165,7],[175,53,235,89,181,118,214,144,6],
      [191,149,242,161,192,197,231,212,5],[204,285,184,309,240,329,206,347,8]],
  },
  wutong: {
    ends:[.47,.23,.5],
    back:[[86,66,37,122,98,152,38,208,14],[172,40,236,87,166,125,218,174,10]],
    front:[[92,71,46,135,130,146,73,192,5.3],[173,62,210,104,156,133,204,189,4.5],
      [101,147,60,202,138,207,84,261,4.8]],
  },
  nanxing: {
    ends:[.29,.29,.52],
    back:[[113,42,79,32,94,74,58,54,9],[183,34,214,29,196,76,225,71,8]],
    front:[[115,37,82,33,91,70,70,60,5],[178,37,202,44,189,82,214,92,5],
      [104,72,88,94,114,110,85,125,4]],
  },
  moli: {
    ends:[.95,.95,.69],
    back:[[98,76,77,170,4,172,25,263,19],[189,75,234,111,184,195,256,226,18],
      [76,140,-1,227,85,248,12,317,20]],
    front:[[115,114,158,174,31,187,111,272,7],[85,98,52,144,83,174,28,185,6],
      [188,72,237,97,174,148,237,178,5],[193,137,198,192,266,192,231,257,8]],
  },
  shian: {
    ends:[.2,.27,.55],
    back:[[111,24,84,9,96,59,67,56,9],[178,37,227,42,194,92,223,104,10]],
    front:[[111,27,81,36,107,71,73,79,5],[194,55,215,73,182,85,213,114,4],
      [105,86,80,106,115,111,94,132,3.5]],
  },
  zhixia: {
    ends:[1,.72,.66],
    back:[[100,69,39,86,101,146,52,147,12],[182,54,247,84,190,120,225,138,12]],
    front:[[85,86,52,104,104,134,62,153,6],[176,40,222,44,195,86,232,82,5],
      [193,89,231,112,164,137,213,158,6]],
  },
  mingchuan: {
    ends:[.84,.79,.88],
    back:[[118,14,96,3,64,36,92,61,6],[167,29,178,16,193,42,189,51,4]],
    front:[[109,22,78,15,74,50,92,55,4.5],[166,26,189,23,179,47,194,55,2.5]],
  },
  yuelan: {
    ends:[.36,.29,.64],
    back:[[99,65,75,160,5,150,14,286,22],[89,95,117,161,37,225,40,307,14],
      [183,57,245,103,177,177,266,251,17]],
    front:[[106,88,66,120,127,140,59,193,5.5],[115,117,150,191,69,243,130,300,6.4],
      [191,56,228,111,180,143,222,168,5],[190,114,183,208,264,231,226,293,6]],
  },
}

// A shared triangle strip per layer. Zero-width duplicate endpoints join
// successive curves without covering the gap between them.
export function appendLocks(vertices, key, wisps, width, height, separated, detached) {
  const {ends}=hair[key]
  const keep=(curves,removed)=>removed ? curves.filter((_,i)=>!removed.includes(i)) : curves
  const back=keep(hair[key].back,detached?.back)
  const front=keep(hair[key].front,detached?.front)
  wisps=keep(wisps,detached?.wisps)
  // Xiaoyu's original forelocks replace the synthetic shoulder cards.
  const curves = separated ? [...back,...front.slice(0,2),...wisps.slice(0,4)] : [...back,...front,...wisps]
  const steps = 32
  for (const [index,curve] of curves.entries()) {
    const [x,y,a,b,c,d,u,v,radius=.74] = curve
    const at = (t,p,q,r,s) => (1-t)**3*p+3*(1-t)**2*t*q+3*(1-t)*t*t*r+t**3*s
    const jointX=at(.45,x,a,c,u), jointY=at(.45,y,b,d,v)
    const fullness = index<back.length ? .72 : .62
    for (let j=0;j<=steps;j++) {
      const t=j/steps
      const px=at(t,x,a,c,u), py=at(t,y,b,d,v)
      const dx=(1-t)**2*(a-x)+2*t*(1-t)*(c-a)+t*t*(u-c)
      const dy=(1-t)**2*(b-y)+2*t*(1-t)*(d-b)+t*t*(v-d)
      const taper=Math.sin(Math.PI*t)**.68*(1.57-1.11*t)
      const spread=j===0 || j===steps ? 0 : (radius*fullness*taper+.72)/Math.hypot(dx,dy)
      for (const edge of [-1,1]) {
        vertices.push(px/width,py/height,x,y,jointX,jointY,-dy*spread*edge,dx*spread*edge,t,(index+1)*edge)
      }
    }
  }
  return {count:curves.length, length:2*(steps+1), rear:back.length, ends}
}
