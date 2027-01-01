import * as T from '/three.module.min.js'

// Expose the HDR scene only once, after contact shading and lens scatter.
// No multisampled half-float target is allocated on constrained devices.
export function finish(renderer, scene, camera) {
  if (!renderer.extensions.has('EXT_color_buffer_float') || matchMedia('(pointer: coarse)').matches)
    return () => renderer.render(scene, camera)
  const depth = new T.DepthTexture(1, 1, T.UnsignedIntType)
  const frame = new T.WebGLRenderTarget(1, 1, { depthTexture: depth, type: T.HalfFloatType, samples: 4 })
  const bright = new T.WebGLRenderTarget(1, 1, {
    type: T.HalfFloatType,
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
  })
  const farField = bright.clone()
  const uniforms = {
    background: { value: null },
    focus: { value: 0 },
    image: { value: frame.texture },
    depth: { value: depth },
    scattered: { value: bright.texture },
    screen: { value: new T.Vector2() },
    clipPlanes: { value: new T.Vector2(camera.near, camera.far) },
  }
  const quad = new T.PlaneGeometry(2, 2),
    ortho = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  function pass(fragmentShader) {
    const card = new T.Mesh(
      quad,
      new T.ShaderMaterial({
        uniforms,
        depthTest: false,
        depthWrite: false,
        vertexShader: 'varying vec2 coord;void main(){coord=uv;gl_Position=vec4(position.xy,0.,1.);}',
        fragmentShader: 'uniform sampler2D image;varying vec2 coord;uniform vec2 screen;\n' + fragmentShader,
      })
    )
    card.frustumCulled = false
    return card
  }
  const threshold = pass(`
    vec3 lift(vec2 offset){
      vec3 c=texture2D(image,coord+offset/screen).rgb;
      return clamp(c-.87,0.,6.);
    }
    void main(){
      gl_FragColor=vec4(.25*(lift(vec2(-1,-1))+lift(vec2(1,1))+lift(vec2(1,-1))+lift(vec2(-1,1))),1.);
    }
  `)
  const cameraDepth = `
    uniform sampler2D depth;
    uniform vec2 clipPlanes;
    uniform float focus;
    float viewDepth(vec2 p) {
      float a=clipPlanes.x,b=clipPlanes.y;
      return a*b/(b-texture2D(depth,p).r*(b-a));
    }
  `
  // Premultiplied background mip levels keep out-of-focus highlights smooth
  // without dragging foreground colours across the silhouette.
  const downsample = pass(
    cameraDepth +
      `
    vec4 farPixel(vec2 d){
      vec2 p=coord+d/screen;
      vec3 c=texture2D(image,p).rgb;
      float weight=smoothstep(focus+.18,focus+.56,viewDepth(p));
      return vec4(c,1.)*weight*(1.+.32*min(3.,dot(c,vec3(.21,.72,.07))));
    }
    void main(){
      gl_FragColor=.25*(farPixel(vec2(-.5,-.5))+farPixel(vec2(.5,-.5))+farPixel(vec2(-.5,.5))+farPixel(vec2(.5,.5)));
    }
  `
  )
  const grade = pass(
    cameraDepth +
      `
    uniform sampler2D scattered,background;
    float horizon(vec2 offset,float z){
      float side=length(offset)*z*.828;
      float rise=z-viewDepth(coord+offset*vec2(screen.y/screen.x,1.));
      return clamp(rise*inversesqrt(side*side+rise*rise),-1.,1.)*(1.-smoothstep(.12,1.36,abs(rise)));
    }
    // Gather only samples behind the subject, so nearby faces do not bleed into
    // the background. The focus band covers the head and both shoulders.
    vec3 portrait(vec3 color,float z){
      float outOfFocus=smoothstep(focus+.23,focus+2.1,z);
      if(outOfFocus==0.)return color;
      float radius=.009*outOfFocus*(1.-smoothstep(1.1,2.35,focus));
      float level=max(0.,log2(max(1.,radius*screen.y*.24)));
      vec2 dir=vec2(.867,.498);
      vec4 sum=vec4(0.);
      for(int i=0;i<16;i++){
        vec2 p=coord+dir*vec2(screen.y/screen.x,1.)*radius*sqrt((float(i)+.5)/16.);
        sum+=textureLod(background,p,level);
        dir=mat2(-.73737,.67549,-.67549,-.73737)*dir;
      }
      float fade=outOfFocus*smoothstep(0.,1.5,radius*screen.y);
      return sum.a>.001?mix(color,sum.rgb/sum.a,fade):color;
    }
    void main(){
      vec3 c=texture2D(image,coord).rgb;
      float z=viewDepth(coord);
      if(focus>0.)c=portrait(c,z);
      float ao=0.;
      if(z<125. && (focus==0. || z<focus+.32)){
        // Symmetric sample pairs cancel a planar slope. Reject large depth jumps at silhouettes.
        float angle=fract(dot(floor(gl_FragCoord.xy),vec2(.754877666,.569840296)))*3.14159;
        vec2 dir=vec2(cos(angle),sin(angle));
        float radius=min(mix(.027,.056,smoothstep(1.,3.,z)),.66/z);
        for(int i=0;i<8;i++){
          float r=(float(i)+.5)/8.;
          vec2 offset=dir*(1.25/screen.y+radius*r*r);
          ao+=max(0.,horizon(offset,z)+horizon(-offset,z)-.095);
          dir=mat2(.362,.932,-.932,.362)*dir;
        }
        c*=max(.39,1.-ao*mix(.068,.094,smoothstep(.9,3.,z)));
      }
      vec3 glow=textureLod(scattered,coord,1.).rgb*.27 + textureLod(scattered,coord,2.65).rgb*.38 + textureLod(scattered,coord,4.8).rgb*.35;
      c+=glow*.26;
      vec2 v=coord-.5;
      c*=1.-.46*dot(v,v);
      c=mix(vec3(dot(c,vec3(.213,.715,.072))),c,1.085);
      gl_FragColor=vec4(max(c,0.),1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      gl_FragColor.rgb=clamp((gl_FragColor.rgb-.44)*1.07+.44,0.,1.);
    }
  `
  )
  return (focus = 0) => {
    uniforms.focus.value = focus
    uniforms.clipPlanes.value.set(camera.near, camera.far)
    const { x: w, y: h } = renderer.getDrawingBufferSize(uniforms.screen.value)
    if (w !== frame.width || h !== frame.height) {
      frame.setSize(w, h)
      bright.setSize(Math.max(1, w >> 2), Math.max(1, h >> 2))
    }
    renderer.setRenderTarget(frame)
    renderer.render(scene, camera)
    if (focus > 0) {
      farField.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1))
      renderer.setRenderTarget(farField)
      renderer.render(downsample, ortho)
      uniforms.background.value = farField.texture
    }
    renderer.setRenderTarget(bright)
    renderer.render(threshold, ortho)
    renderer.setRenderTarget(null)
    renderer.render(grade, ortho)
  }
}
