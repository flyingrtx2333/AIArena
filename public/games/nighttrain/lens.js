import * as T from '/three.module.min.js'

// Separate the bloom from the full-resolution focus pass. Each tap is bilinear,
// so the quarter-size buffer starts with the average of a 4x4 pixel footprint.
const highlights = `
  uniform sampler2D beauty;
  uniform vec2 texel;
  varying vec2 uv0;
  vec3 hot(vec2 p){
    vec3 c = texture2D(beauty,p).rgb;
    float l = max(c.r,max(c.g,c.b));
    float knee = smoothstep(.48,1.4,l);
    return c * knee * min(1.,4./max(l,.001));
  }
  void main(){
    vec2 crossOffset = vec2(texel.x,-texel.y);
    vec3 sum = hot(uv0-texel) + hot(uv0+texel) + hot(uv0+crossOffset) + hot(uv0-crossOffset);
    gl_FragColor = vec4(sum*.25,1.);
  }
`
const diffuse = `
  uniform sampler2D source;
  uniform vec2 stepUV;
  varying vec2 uv0;
  vec3 pair(float r) {
    return texture2D(source,uv0+stepUV*r).rgb + texture2D(source,uv0-stepUV*r).rgb;
  }
  void main(){
    vec3 blur = .16*texture2D(source,uv0).rgb + .264*pair(1.44)
              + .122*pair(3.34) + .034*pair(5.29);
    gl_FragColor = vec4(blur,1.);
  }
`

// Compare opposite samples for contact shadows. Use a fixed aperture pattern
// for the lens so polished metal does not sparkle as it moves across pixels.
const composite = `
  uniform sampler2D beauty, depth, glow;
  uniform vec2 texel;
  uniform float nearPlane, farPlane, focus, aperture, phase;
  varying vec2 uv0;
  float distanceAt(vec2 p) {
    float z = texture2D(depth, p).r;
    return nearPlane*farPlane/(farPlane+z*(nearPlane-farPlane));
  }
  float film(vec2 p) {
    return fract(52.982 * fract(dot(p,vec2(.06711,.005837))));
  }
  float edge(float dz,float r) {
    return dz/sqrt(dz*dz+r*r) * (1.0-smoothstep(.08,.34,abs(dz)));
  }
  void main() {
    vec2 uv = uv0;
    float z = distanceAt(uv);
    float grain = film(gl_FragCoord.xy + phase);
    float a = 2.4*film(gl_FragCoord.xy);
    vec2 dir = vec2(cos(a),sin(a));
    mat2 spin = mat2(-.73737,.67549,-.67549,-.73737);
    vec2 dy = vec2(texel.x/texel.y,1.);
    float occ = 0.;
    for (int i=0;i<7;i++) {
      float u = (float(i)+.5)/7.;
      float r = .005 + u*u*.066;
      vec2 stepUV = dir*dy*r/max(z,.5);
      float z1 = distanceAt(uv+stepUV);
      float z2 = distanceAt(uv-stepUV);
      occ += max(0.,edge(z-z1-.001,r)+edge(z-z2-.001,r));
      dir = spin*dir;
    }
    float coc = min(.0055,aperture*abs(focus-z)/max(.15,z));
    vec3 rgb = texture2D(beauty,uv).rgb;
    if(coc > .4*texel.y) {
      vec3 blurred = rgb;
      float weights = 1.;
      dir = vec2(1.,0.);
      for(int i=0;i<12;i++){
        vec2 p = uv+dir*dy*coc*sqrt((float(i)+.5)/12.);
        float weight = smoothstep(-.2,-.016,distanceAt(p)-z);
        blurred += texture2D(beauty,p).rgb*weight;
        weights += weight;
        dir = spin*dir;
      }
      rgb = mix(rgb,blurred/weights,smoothstep(.4,1.2,coc/texel.y));
    }
    rgb *= exp(-.151*occ);
    rgb += texture2D(glow,uv).rgb*.115;
    vec2 radius = uv-.5;
    rgb *= (1.06-.82*dot(radius,radius));
    float luma = dot(rgb,vec3(.2126,.7152,.0722));
    rgb *= mix(vec3(.89,.966,1.12), vec3(1.03,.967,.88), smoothstep(.01,.45,luma));
    gl_FragColor = vec4(rgb,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    gl_FragColor.rgb += vec3((grain-.5)*.012);
  }
`

export function createLens(renderer, camera) {
  if (!renderer.extensions.has('EXT_color_buffer_float')) return null
  const gl = renderer.getContext()
  // The device's overall sample limit can exceed that of its half-float buffer.
  const counts = gl.getInternalformatParameter(gl.RENDERBUFFER,gl.RGBA16F,gl.SAMPLES) || []
  const color = new T.WebGLRenderTarget(1,1,{
    type:T.HalfFloatType,
    samples:Math.max(0,...Array.from(counts).filter(n=>n<=4)),
    depthTexture:new T.DepthTexture(1,1,T.UnsignedIntType)
  })
  const small = () => new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,depthBuffer:false})
  const bloom = small(), temp = small()
  const uniforms = {
    beauty:{value:color.texture}, depth:{value:color.depthTexture}, glow:{value:bloom.texture},
    nearPlane:{value:camera.near}, farPlane:{value:camera.far},
    texel:{value:new T.Vector2()}, phase:{value:0}, focus:{value:2.4}, aperture:{value:.003}
  }
  const plane = new T.PlaneGeometry(2,2)
  const screen = new T.OrthographicCamera(-1,1,1,-1,0,1)
  function pass(target,fragmentShader,inputs) {
    const quad = new T.Mesh(plane,new T.ShaderMaterial({
      uniforms:inputs,fragmentShader,depthTest:false,depthWrite:false,toneMapped:!target,
      vertexShader:'varying vec2 uv0; void main(){ uv0=uv; gl_Position=vec4(position.xy,0.,1.); }'
    }))
    return () => {
      renderer.setRenderTarget(target)
      renderer.render(quad,screen)
    }
  }
  const x = new T.Vector2(), y = new T.Vector2()
  const bright = pass(bloom,highlights,{beauty:uniforms.beauty,texel:uniforms.texel})
  const horizontal = pass(temp,diffuse,{source:{value:bloom.texture},stepUV:{value:x}})
  const vertical = pass(bloom,diffuse,{source:{value:temp.texture},stepUV:{value:y}})
  const finish = pass(null,composite,uniforms)
  return {
    resize(w,h) {
      color.setSize(w,h)
      const bw = Math.ceil(w/4), bh = Math.ceil(h/4)
      bloom.setSize(bw,bh)
      temp.setSize(bw,bh)
      const spread = Math.max(1.1,h/510)
      x.set(spread/bw,0)
      y.set(0,spread/bh)
      uniforms.texel.value.set(1/w,1/h)
    },
    draw(scene,seconds,focus,aperture) {
      uniforms.phase.value = Math.floor(24*seconds)
      uniforms.focus.value = focus
      uniforms.aperture.value = aperture
      renderer.setRenderTarget(color)
      renderer.render(scene,camera)
      bright()
      horizontal()
      vertical()
      finish()
    }
  }
}
