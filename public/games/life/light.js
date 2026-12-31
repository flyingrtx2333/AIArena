import * as T from '/three.module.min.js'

// Orthographic depth is linear. Estimate contact shadows in world units so
// each doorway, pleat and cushion keeps its depth across camera zoom levels.
export function lighting(renderer, camera) {
  const target = new T.WebGLRenderTarget(1, 1, {
    depthTexture: new T.DepthTexture(1, 1),
    samples: Math.min(4, renderer.capabilities.maxSamples),
    type: renderer.extensions.has('EXT_color_buffer_float') ? T.HalfFloatType : T.UnsignedByteType,
  })
  const output = new T.Scene(),
    quadCamera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const uniforms = {
    base: { value: target.texture },
    depth: { value: target.depthTexture },
    meters: { value: new T.Vector2() },
    range: { value: camera.far - camera.near },
    pixel: { value: new T.Vector2() },
  }
  const material = new T.ShaderMaterial({
    uniforms,
    depthTest: false,
    depthWrite: false,
    vertexShader: `
      varying vec2 st;
      void main(){ st=uv; gl_Position=vec4(position.xy,0.,1.); }
    `,
    fragmentShader: `
      varying vec2 st;
      uniform vec2 meters,pixel;
      uniform float range;
      uniform sampler2D base,depth;
      float z(vec2 p){return -texture2D(depth,p).x*range;}
      float slope(vec2 delta,float h){
        float f=z(st+delta)-h, b=h-z(st-delta);
        return abs(f)<abs(b)?f:b;
      }
      void main() {
        vec3 c=texture2D(base,st).rgb;
        float h=z(st);
        vec3 normal=normalize(vec3(-slope(vec2(pixel.x,0.),h),-slope(vec2(0.,pixel.y),h),pixel.x*meters.x));
        float sum=0.;
        vec2 dir=vec2(.866,.5);
        for(int i=0;i<24;i++) {
          float t=(float(i)+.5)/24.;
          vec2 uv=st+dir*(.022+.61*t*t)/meters;
          vec2 q=(floor(uv/pixel)+.5)*pixel;
          vec3 v=vec3((q-st)*meters,z(q)-h);
          float len=max(.0001,length(v));
          sum+=max(0.,(dot(normal,v)-.004)/len-.045)*(1.-smoothstep(.05,.72,len));
          dir=mat2(-.73737,.67549,-.67549,-.73737)*dir;
        }
        c*=exp(-sum*vec3(.137,.144,.152));
        c*=vec3(.983,1.012,1.09);
        vec2 vignette=st-.5;
        c*=1.06-.53*dot(vignette,vignette);
        c=pow(max(vec3(0),c),vec3(1.047));
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
      }
    `,
  })
  output.add(new T.Mesh(new T.PlaneGeometry(2, 2), material))
  const size = new T.Vector2()
  return (scene) => {
    renderer.getDrawingBufferSize(size)
    target.setSize(size.x, size.y)
    uniforms.pixel.value.set(1 / size.x, 1 / size.y)
    uniforms.meters.value.set(camera.right - camera.left, camera.top - camera.bottom)
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    renderer.setRenderTarget(null)
    renderer.render(output, quadCamera)
  }
}
