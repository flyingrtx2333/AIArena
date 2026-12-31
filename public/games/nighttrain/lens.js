import * as T from '/three.module.min.js'

// Work in linear light until the very last pass. Compare pairs of depths on
// opposite sides of the pixel so a sloping flat surface doesn't occlude itself.
const fragmentShader = `
  uniform sampler2D beauty, depth;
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
    float a = 6.2831853*film(floor(gl_FragCoord.xy*.5));
    vec2 dir = vec2(cos(a),sin(a));
    mat2 spin = mat2(-.73737,.67549,-.67549,-.73737);
    vec2 dy = vec2(texel.x/texel.y,1.);
    vec3 base = texture2D(beauty,uv).rgb;
    float coc = min(.009,aperture*abs(focus-z)/max(.15,z));
    float occ = 0.;
    vec3 blurred = base, light = vec3(0.);
    float weights = 1.;
    for (int i=0;i<10;i++) {
      float u = (float(i)+.5)*.1;
      vec2 offset = dir * dy;
      float r = .006 + u*u*.075;
      vec2 stepUV = offset*r/max(z,.5);
      float z1 = distanceAt(uv+stepUV);
      float z2 = distanceAt(uv-stepUV);
      occ += max(0.,edge(z-z1-.0009,r) + edge(z-z2-.0009,r));
      vec2 p = uv + offset*coc*sqrt(u);
      float weight = smoothstep(-.26,-.024,distanceAt(p)-z);
      blurred += texture2D(beauty,p).rgb*weight;
      weights += weight;
      vec3 sampleColor = texture2D(beauty,uv+offset*(.002+u*u*.049)).rgb;
      light += clamp(sampleColor-vec3(.54),0.,1.85);
      dir = spin*dir;
    }
    vec3 rgb = blurred/weights;
    rgb *= exp(-.124*occ);
    rgb += light*.013;
    vec2 radius = uv-.5;
    rgb *= (1.06-.82*dot(radius,radius));
    float luma = dot(rgb,vec3(.2126,.7152,.0722));
    rgb *= mix(vec3(.88,.954,1.09), vec3(1.03,.957,.858), smoothstep(.01,.45,luma));
    gl_FragColor = vec4(rgb,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    gl_FragColor.rgb += vec3((grain-.5)*.018);
  }
`

export function createLens(renderer, camera) {
  // On mobile GPUs without a renderable HDR format keep direct, antialiased WebGL.
  if (!renderer.extensions.has('EXT_color_buffer_float')) return null
  const color = new T.WebGLRenderTarget(1,1,{
    type:T.HalfFloatType,
    samples:Math.min(4,renderer.capabilities.maxSamples),
    depthTexture:new T.DepthTexture(1,1,T.UnsignedIntType)
  })
  const uniforms = {
    beauty:{value:color.texture}, depth:{value:color.depthTexture},
    nearPlane:{value:camera.near}, farPlane:{value:camera.far},
    texel:{value:new T.Vector2()}, phase:{value:0}, focus:{value:2.4}, aperture:{value:.003}
  }
  const plate = new T.Scene()
  const screen = new T.OrthographicCamera(-1,1,1,-1,0,1)
  plate.add(new T.Mesh(new T.PlaneGeometry(2,2), new T.ShaderMaterial({
    uniforms, fragmentShader, depthTest:false, depthWrite:false,
    vertexShader:'varying vec2 uv0; void main(){ uv0=uv; gl_Position=vec4(position.xy,0.,1.); }'
  })))
  return {
    resize(w,h) {
      color.setSize(w,h)
      uniforms.texel.value.set(1/w,1/h)
    },
    draw(scene,seconds,focus,aperture) {
      uniforms.phase.value = Math.floor(24*seconds)
      uniforms.focus.value = focus
      uniforms.aperture.value = aperture
      renderer.setRenderTarget(color)
      renderer.render(scene,camera)
      renderer.setRenderTarget(null)
      renderer.render(plate,screen)
    }
  }
}
