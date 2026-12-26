import * as T from '../../../../three.module.min.js'
export const { PI, sin, cos } = Math
export const tau = 2 * PI
export const v = (...a) => new T.Vector3(...a)
export const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x))
export const mix = (a, b, t) => a + (b - a) * t
export function joint(parent, name, x = 0, y = 0, z = 0) {
  const g = new T.Group()
  g.name = name
  parent.add(g)
  g.position.set(x, y, z)
  return g
}

// The palette and the painted eye atlas are authored in display space.
export function ink(map = null, drape = false) {
  return new T.ShaderMaterial({
    side: T.DoubleSide,
    uniforms: { paint: { value: map }, counter: { value: new T.Matrix3() } },
    defines: map ? { FACE: 1 } : drape ? { DRAPE: 1 } : {},
    vertexShader: `
      attribute vec3 dye;
      uniform mat3 counter;
      varying vec3 tint, n;
      varying vec2 coord;
      void main(){
        coord=uv;
        tint=dye;
        vec3 p=position, dir=normal;
        #ifdef DRAPE
          float k=1.-smoothstep(-1.55,-.24,p.y);
          vec3 neck=vec3(0.,-.56,0.);
          p=mix(p,neck+counter*(p-neck),k);
          dir=mix(dir,counter*dir,k);
        #endif
        n=normalMatrix*dir;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,
    fragmentShader: `
      varying vec3 tint, n;
      varying vec2 coord;
      uniform sampler2D paint;
      void main(){
        vec3 N=normalize(n);
        if(N.z<0.) N=-N;
        float l=dot(N,vec3(-.42,.66,.62));
        float lit=smoothstep(-.14,-.04,l);
        float rim=pow(1.-clamp(N.z,0.,1.),3.);
        #ifdef FACE
          vec3 base=texture2D(paint,coord).rgb;
          vec3 rgb=base*mix(vec3(.93,.82,.85),vec3(1.),smoothstep(-.41,-.26,l));
          rgb+=vec3(.02,.023,.03)*rim;
        #else
          vec3 rgb=tint*mix(vec3(.72,.68,.78),vec3(.965,.954,.983),lit);
          rgb+=tint*(.066*l+.04*smoothstep(.69,.8,l));
          rgb+=vec3(.115,.124,.16)*rim;
          rgb*=1.-.34*(1.-smoothstep(.0,.17,N.z));
        #endif
        gl_FragColor=vec4(rgb,1.);
      }`,
  })
}

export function rgb(hex) {
  if (Array.isArray(hex)) return hex
  return [hex >> 16, (hex >> 8) & 255, hex & 255].map((x) => x / 255)
}
export function blend(a, b, t) {
  const q = rgb(b)
  return rgb(a).map((x, i) => mix(x, q[i], t))
}

// Bake the accessories and fabric of each rigid link into one indexed mesh.
// Revolve horizontal sections around Y, or sweep an elliptical profile along
// an arbitrary spine. Width and depth live in the transported local frame.
export class Part {
  pos = []
  dye = []
  uv = []
  indices = []
  grid(cols, rows, point) {
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= cols; i++) {
        const [p, c, u = i / cols, w = j / rows] = point(i / cols, j / rows, i, j)
        this.pos.push(p.x, p.y, p.z)
        this.dye.push(...rgb(c))
        this.uv.push(u, w)
        const k = this.pos.length / 3 - 1
        if (i && j) this.indices.push(k - cols - 2, k - cols - 1, k, k - cols - 2, k, k - 1)
      }
  }
  // Rows: y, width, depth, z offset, x offset
  loft(c, rows, n = 28, shape = null) {
    this.grid(n, rows.length - 1, (u, t, i, j) => {
      const [y, w, d = w, z = 0, x = 0] = rows[j],
        a = (u - 0.5) * tau
      const p = v(x + w * sin(a), y, z + d * cos(a))
      return shape ? shape(p, a, t, j) : [p, c]
    })
  }
  ball(c, x, y, z, w, h = w, d = w, rz = 0, n = 14) {
    this.grid(n, Math.max(6, Math.round(n * 0.62)), (u, t) => {
      const a = u * tau,
        b = (t - 0.5) * PI,
        xx = w * sin(a) * cos(b),
        yy = h * sin(b)
      return [v(x + cos(rz) * xx - sin(rz) * yy, y + sin(rz) * xx + cos(rz) * yy, z + d * cos(a) * cos(b)), c]
    })
  }
  path(c, points, r, options = {}) {
    const { side = [1, 0, 0], depth = 1, steps = points.length * 3, edges = 9, paint } = options
    const curve = new T.CatmullRomCurve3(points.map((p) => v(...p)))
    let across = v(...side),
      normal,
      center
    this.grid(edges, steps, (u, t, i) => {
      if (!i) {
        center = curve.getPoint(t)
        const axis = curve.getTangent(t)
        across.addScaledVector(axis, -axis.dot(across))
        if (across.lengthSq() < 1e-6) across.crossVectors(axis, Math.abs(axis.y) < 0.9 ? v(0, 1, 0) : v(0, 0, 1))
        across.normalize()
        normal = v().crossVectors(axis, across)
      }
      const w = typeof r === 'function' ? r(t) : r,
        a = u * tau
      const p = center
        .clone()
        .addScaledVector(across, w * cos(a))
        .addScaledVector(normal, w * depth * sin(a))
      return [p, paint ? paint(t, cos(a), p) : c]
    })
  }
  finish(parent, material, name = 'mesh') {
    if (!this.indices.length) return
    const geo = new T.BufferGeometry()
    for (const [key, values, n] of [
      ['position', this.pos, 3],
      ['dye', this.dye, 3],
      ['uv', this.uv, 2],
    ])
      geo.setAttribute(key, new T.Float32BufferAttribute(values, n))
    geo.setIndex(this.indices)
    geo.computeVertexNormals()
    const mesh = new T.Mesh(geo, material)
    mesh.name = name
    parent.add(mesh)
    return mesh
  }
}
