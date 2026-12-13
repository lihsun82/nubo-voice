// The approved V5 seated view has closed lips. Animate in its own texture
// coordinates, before the WebGL head transform, leaving the hand rig untouched.
// The seam follows the oblique smile. The teeth use the same V5 portrait atlas.
const seatedSpeech = `
 if (part>3.5 && E.w>.001 && pt.x>782. && pt.x<860. && pt.y>338. && pt.y<415.) {
   float u = (pt.x-821.)/38.;
   float seam = 370.445 + u*(13.261 + u*(-14.008 - 5.79*u));
   float rounded = max(M.y,V.y);
   float x = (u-.04)*mix(1.10,1.57,rounded);
   float arch = max(0.,1.-x*x);
   float gap = E.w*17.5*pow(arch,1.24+.46*rounded);
   if (gap>.015) {
     float y = pt.y - seam;
     float top = -.23*gap;
     float bottom = .77*gap;
     float offset = y<top ? top*(1.-smoothstep(0.,11.,top-y)) :
                    bottom*(1.-smoothstep(0.,24.,y-bottom));
     vec3 skin = support(pt-vec2(-.20,1.)*offset).rgb;
     float d = y-top;
     float depth = clamp(d/gap,0.,1.);
     vec3 inside = mix(vec3(.21,.05,.045),vec3(.54,.21,.18),smoothstep(.44,1.,depth)*arch);
     vec3 teeth = support(vec2(212.5+31.*x,210.6-5.*x*x+3.5*x+clamp(d,0.,5.)*.64)).rgb;
     float edge = min(4.3*arch,gap*.47)*(1.-.55*rounded);
     inside = mix(inside,teeth*.91,(1.-smoothstep(edge-.75,edge+.5,d))*smoothstep(1.4,4.1,gap));
     float coverage = smoothstep(-.72,.72,d)*smoothstep(-.72,.72,bottom-y);
     c.rgb = mix(skin,inside,coverage*smoothstep(0.,1.1,gap));
   }
 }
`;

// The packaged shader is a JSON string. Add the seated pass once after
// authenticated decryption, without exposing the private texture files.
export function withSeatedSpeech(program: string) {
  const anchor = "if(c.a<.024)discard;";
  const at = program.indexOf(anchor);
  if (at < 0 || at > program.indexOf("const images=")) return program;
  return program.slice(0,at) + JSON.stringify(seatedSpeech).slice(1,-1) + program.slice(at);
}
