// Adapted from the user's original sauron_eye_panel.html: a local, per-node
// 64x48 procedural pixel-art renderer. No demo controls or external resources.
const W=64,H=48,CX=32,CY=24;
const clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v));
const hash=(x,y,t)=>{let h=(x*374761393+y*668265263+t*2147483647)|0;h=(h^(h>>>13))*1274126177|0;return((h^(h>>>16))>>>0)/4294967295};
const BAY=[[0,8,2,10],[12,4,14,6],[3,11,1,9],[15,7,13,5]].map(r=>r.map(v=>(v+.5)/16));

/* ---------- States: palette, flames and a set of animation clips each ---------- */
const STEP=(t,seq,len)=>seq[Math.floor(Math.max(0,t)/len)%seq.length];
const L=(n,d,p,desc)=>({n,d,p,desc});
const SAW=ph=>ph<.8?-1+2*ph/.8:1-2*(ph-.8)/.2;
const SWEEP=t=>{const ph=(t*.45)%1;return{o:.88,x:SAW(ph),kx:12,scan:1,sx:3+ph*(W-6)}};
const SUSP=t=>{const on=t>.25&&t<2.1;return{o:on?.55:1,x:on?-.6:0,y:on?.6:0,pw:on?.8:1}};
const SUSPS=t=>({...SUSP(t),o:t>.25&&t<2.1?.55:.88});
const SUSPW=t=>({...SUSP(t),o:t>.25&&t<2.1?.55:.92});
const SUSPD='Narrows the eye and focuses down-left, then relaxes.';
const STATES={
  idle:{label:'IDLE',fi:.8,pal:[[10,10,11],[40,40,44],[88,88,94],[142,142,150],[205,205,212]],clips:[
    L('Sleep',4,()=>({o:0}),'Eye shut, flames burning low.'),
    L('Dream',3,t=>{const a=t>1.1&&t<1.8;return{o:a?.34:0,x:a?-.5:0}},'The eye twitches open for a moment, as if dreaming.'),
    L('Peek',3,t=>{const a=t<1.8;return{o:a?.32:0,x:a?.8*Math.sin(t*3):0}},'Half-opens and glances around, then shuts again.')]},
  normal:{label:'NORMAL',fi:1,pal:[[4,10,6],[10,56,26],[22,128,56],[70,200,90],[196,255,160]],clips:[
    L('Calm',4,()=>({o:1}),'Eye open and relaxed, watching the workflow.'),
    L('Look around',5,t=>({x:.9*STEP(t,[-1,1,0],1.6)}),'Looks left, right, then back to center.'),
    L('Curious',4,t=>({x:t<2?.6:-.5,y:t<2?-1:.5}),'Glances up and right, then down and left.'),
    L('Suspicion',3,SUSP,SUSPD)]},
  warning:{label:'WARNING',fi:1.1,pal:[[12,8,2],[72,40,4],[170,98,6],[245,170,16],[255,232,120]],clips:[
    L('Restless',4,t=>({o:.92,x:.9*STEP(t,[-1,.8,-.4,1,-.9,.3],.45),y:.3*Math.sin(t*5),pw:.85,kx:14}),'The pupil darts around nervously.'),
    L('Twitch',3,t=>({o:.95,x:t>.6&&t<1.8?STEP(t-.6,[-1,1],.2):0,pw:.8,kx:16}),'Quick left-right flicks, like a nervous tic.'),
    L('On edge',7.2,t=>{const P=1.8,side=Math.floor(t/P)%2?1:-1,open=t%P<.2;return{o:open?.95:.55,x:.7*side,y:open?0:.5,pw:open?1:.75,kx:16}},'Narrows on one side and holds, then snaps cleanly to the other, and repeats.'),
    L('Flinch',3,t=>t<.8?{o:.92,pw:.9}:t<1.3?{o:1.08,pw:.5,sh:1.4,fi:1.6,y:-.3}:{o:.92,pw:.85,sh:.2,x:.3*Math.sin(t*3)},'Startled: the eye jerks wide, the pupil clamps and the flames flare, then it settles.'),
    L('Suspicion',3,SUSPW,SUSPD),
    L('Freeze',3.6,t=>t<1.4?{o:.95,x:STEP(t,[-1,1,-.7,.8],.35),kx:16}:{o:1,x:0,pw:.55,sh:.15,kx:10},'Darts around, then freezes dead center with a tight pupil, as if it heard something.'),
    L('Sudden check',2.6,t=>({o:.97,x:t<.4?0:t<1.1?-1:t<1.8?1:0,kx:14}),'A sharp look left, then right, then back to center.')]},
  critical:{label:'CRITICAL',fi:1.4,pal:[[12,2,3],[80,6,10],[190,14,18],[255,60,30],[255,170,110]],clips:[
    L('Locked on',4,()=>({o:1.08,pw:.55,sh:.6}),'Eye wide open, pupil thin, trembling. The base alert pose.'),
    L('Hunt',4,t=>({o:1.08,pw:.85,sh:.6,x:.95*STEP(t,[-1,1,-.5,.9,0],.7),kx:16}),'Snaps rapidly left and right, hunting for the threat.'),
    L('Pulse',4,t=>{const b=Math.pow(Math.max(0,Math.sin(t*5)),4);return{o:1.04+.06*b,pw:.8-.3*b,sh:.3+.6*b,fi:1.25+.4*b}},'A heartbeat: on every beat the pupil clamps and the flames flare.'),
    L('Stare down',4,t=>({o:.98+.03*t,pw:Math.max(.5,1-.14*t),sh:.2+.12*t,fi:1.2+.05*t}),'Starts relaxed, then the pupil slowly tightens as it locks onto its target.')]},
  scanning:{label:'SCANNING',fi:.9,pal:[[3,6,14],[10,30,84],[24,86,200],[70,160,255],[190,230,255]],clips:[
    L('Sweep',4.4,SWEEP,'The pupil sweeps left to right while a beam crosses the screen.'),
    L('Ping-pong',4,t=>{const ph=.5+.5*Math.sin(t*1.6);return{o:.88,x:-1+2*ph,kx:12,scan:1,sx:3+ph*(W-6)}},'Beam and pupil glide back and forth.'),
    L('Look around',5,t=>({o:.88,x:.9*STEP(t,[-1,1,0],1.6),kx:8}),'Looks left, right, then back to center, checking its surroundings.'),
    L('Rescan',2.2,t=>SWEEP(t*2),'Two quick passes, as if double-checking the workflow.'),
    L('Twitch',3,t=>({o:.88,x:t>.6&&t<1.8?STEP(t-.6,[-1,1],.2):0,pw:.8,kx:16}),'Quick left-right flicks, as if it just spotted a change.'),
    L('Suspicion',3,SUSPS,'Narrows the eye and focuses down-left, inspecting a detail.'),
    L('Lock on',4,t=>t<2.2?SWEEP(t):{o:.7,x:0,pw:.55,scan:0},'Sweeps once, then freezes and narrows on a target.')]},
  fury:{label:'FURY',fi:1.5,pal:[[10,0,16],[58,6,92],[128,18,176],[214,64,235],[255,200,250]],clips:[
    L('Rage',3,t=>({o:.82+.08*Math.sin(t*7),sl:.95,pw:.45,sh:1.5,fi:1.5+.25*Math.sin(t*9)}),'Brow slammed down, violent shaking, flames flaring.'),
    L('Seethe',4,t=>({o:.7,sl:.9,pw:.5,sh:.6,fi:1.35,x:.8*Math.sin(t*1.3),y:.2*Math.sin(t*2)}),'A slow angry glare sweeping side to side, shaking with restrained fury.'),
    L('Glare',4,()=>({o:.6,sl:.8,pw:.5,sh:.3,fi:1.3}),'Narrowed eye fixed straight ahead. Cold and steady.'),
    L('Outburst',4.4,t=>t<1?{o:.5,sl:.9,pw:.5,sh:.2,fi:1}:t<2.6?{o:1.05,sl:1,pw:.45,sh:2.2,fi:1.5+.3*Math.sin(t*14),fl:Math.min(1,1.6*Math.sin(Math.PI*(t-1)/1.6))}:{o:.7,sl:.8,pw:.5,sh:.5,fi:1.2},'Builds up squinting, then explodes: the purple fire floods the whole screen, then recedes.')]},
  vigilance:{label:'VIGILANCE',fi:1,pal:[[10,5,4],[74,15,6],[179,39,10],[242,120,12],[255,212,90]],clips:[
    L('Watch',8.8,t=>({o:.93+.07*Math.sin(t*.6),x:.9*STEP(t,[-1,0,1,0],2.2),y:.3*Math.sin(t*.4),kx:3}),'Slow, patient sweep with a pause at each side.'),
    L('Curious',4.4,t=>({o:.93,x:t<2.2?.6:-.5,y:t<2.2?-1:.5,kx:3}),'Looks up and right, then down and left, unhurried.'),
    L('Slow blink',3.6,t=>({o:t>.6&&t<1.8?0:.95,ko:5,kx:3}),'A slow, deliberate blink, like a predator resting its eyes for a moment.'),
    L('Focus',3.6,t=>{const on=t>.3&&t<2.6;return{o:on?.6:.95,pw:on?.6:1,kx:3}},'Narrows and holds a steady gaze on one point, then relaxes.'),
    L('Suspicion',3,SUSP,SUSPD),
    L('Sudden check',2.6,t=>({o:.97,x:t<.4?0:t<1.1?-1:t<1.8?1:0,kx:9}),'A sharp look left, then right over its shoulder, then back to the patient watch.'),
    L('Peer up',4,t=>({o:.9,y:-1,x:.4*Math.sin(t*.8),kx:3}),'Looks up slowly, scanning above.')]}
};
const ACTIONS={
  blink:{label:'Blink',d:.38,fn:(u,p)=>{if(u<.5)p.o=0}},
  left:{label:'Look left',d:1.3,fn:(u,p)=>{p.o=Math.max(p.o,.95);p.x=-1;p.y=0}},
  right:{label:'Look right',d:1.3,fn:(u,p)=>{p.o=Math.max(p.o,.95);p.x=1;p.y=0}},
  up:{label:'Look up',d:1.3,fn:(u,p)=>{p.o=Math.max(p.o,.95);p.x=0;p.y=-1}},
  squint:{label:'Squint',d:1.4,fn:(u,p)=>{p.o=.28}},
  glance:{label:'Glance',d:1.1,fn:(u,p)=>{p.o=Math.max(p.o,.95);p.x=u<.33?-1:u<.7?1:0}},
  suspicion:{label:'Suspicion',d:2.4,fn:(u,p)=>{if(u<.85){p.o=.55;p.x=-.6;p.y=.6}p.pw=Math.min(p.pw,.8)}}
};
const FLUTTER={d:.5,fn:(u,p)=>{if(u<.15)p.o=0;else if(u<.3)p.o=.45;else if(u<.4)p.o=.05}};
const DEF={o:1,x:0,y:0,pw:1,sl:0,sh:0,kx:8,scan:0,sx:0,fl:0,ko:26};

const CLIPS = {
    idle: ["Sleep", "Dream", "Peek"],
    normal: ["Calm", "Look around", "Curious"],
    warning: ["Restless", "Suspicion", "Sudden check"],
    critical: ["Locked on", "Hunt", "Pulse"],
    scanning: ["Sweep", "Rescan"],
    vigilance: ["Watch", "Slow blink", "Focus"],
    fury: ["Rage", "Seethe", "Glare"],
};
for (const [state, clips] of Object.entries(CLIPS)) {
    STATES[state].clips = STATES[state].clips.filter(clip => clips.includes(clip.n));
}

// Severity remains independent of the animation. Execution failure is scoped
// to the watched workflow by its owner, and stays visible until the next run.
export function watchEyeState({failed, reading, checking, result, running, hasReference}) {
    if (failed) return "fury";
    if (running && result === "error") return "critical";
    if (running && result === "warning") return "warning";
    if (reading || checking) return "scanning";
    if (result === "error") return "critical";
    if (result === "warning") return "warning";
    if (!hasReference) return "idle";
    if (running) return "vigilance";
    return result === "success" ? "normal" : "idle";
}

// Extra space around the floating screen for a rounded, handheld-device shell.
const FLOATING_FRAME_X = 26; // 12px padding and 1px border on each side
const FLOATING_FRAME_Y = 32; // 12px padding per side, 2px border and 6px margin

export function createWatchEye(isNodeVisible = () => true, nodeColor = () => "#353535", isFloating = () => false) {
    const bezel = document.createElement("div");
    bezel.style.cssText = "box-sizing:border-box;align-self:center;flex:none;width:100%;margin:3px auto;padding:8px;border-radius:12px;border:1px solid #666;background:#2b2b2b;box-shadow:inset 0 1px 4px #0005,0 2px 6px #0003";
    let lastColor, lastFloating;
    function syncTheme() {
        const color = nodeColor() || "#353535";
        const floating = isFloating();
        if (color === lastColor && floating === lastFloating) return;
        lastColor = color;
        lastFloating = floating;
        // Use the node's hue for both shells, keeping the floating shape distinct.
        bezel.style.borderColor = `color-mix(in srgb,${color},white ${floating ? 18 : 24}%)`;
        bezel.style.background = floating
            ? `linear-gradient(155deg,color-mix(in srgb,${color},white 9%) 0%,color-mix(in srgb,${color},black 24%) 48%,color-mix(in srgb,${color},black 52%) 100%)`
            : `color-mix(in srgb,${color},black 24%)`;
        bezel.style.padding = floating ? "12px" : "8px";
        bezel.style.borderRadius = floating ? "23px" : "12px";
        bezel.style.boxShadow = floating ? "inset 0 1px 2px #ffffff26,inset 0 -3px 5px #0009,0 3px 8px #0005" : "inset 0 1px 4px #0005,0 2px 6px #0003";
        screen.style.borderRadius = floating ? "10px" : "7px";
        screen.style.boxShadow = floating ? `0 0 0 2px #080808,0 0 0 3px color-mix(in srgb,${color},white 18%)` : "0 0 0 2px #000";
    }
    const screen = document.createElement("div");
    screen.style.cssText = "position:relative;border-radius:7px;overflow:hidden;background:#0a0504;aspect-ratio:4/3;box-shadow:0 0 0 2px #000";
    syncTheme();
    const cv = document.createElement("canvas");
    cv.width = W; cv.height = H;
    cv.style.cssText = "display:block;width:100%;height:100%;image-rendering:pixelated";
    cv.setAttribute("role", "img");
    const overlay = document.createElement("div");
    overlay.style.cssText = "position:absolute;inset:0;pointer-events:none;background:repeating-linear-gradient(0deg,#0000 0 2px,#0004 2px 3px),radial-gradient(120% 100% at 50% 50%,#0000 55%,#000b 100%)";
    screen.append(cv, overlay); bezel.append(screen);
    const ctx = cv.getContext?.("2d"), img = ctx?.createImageData(W,H);
    let state="idle",ci=0,c0=0,nextBlink=3,act=null,slowUntil=0;
    let fromP=null,blendT0=0,lastP=null;
    let clock=0,lastFrame=null,acc=0,frame=null,enabled=true,disposed=false,intersecting=true;
    const cur={o:0,x:0,y:0,pw:1,sl:0,sh:0,scan:0,sx:0,fi:.8,fl:0};
    const curPal=STATES.idle.pal.map(c=>c.slice());
    const startBlend=()=>{if(lastP){fromP={...lastP};blendT0=clock}};
    function playClip(i){startBlend();ci=i;c0=clock}
    function setState(n){
        if(!STATES[n] || n===state)return;
        startBlend();const prev=state;state=n;ci=0;c0=clock;act=null;
        if(prev==="idle" && n!=="idle")act={t0:clock,def:FLUTTER};
        if(n==="idle")slowUntil=clock+1.6;
        describe();
    }
    function describe(){
        // Accessible/hover state, not an on-screen text message.
        const label="Eye of Sauron: "+STATES[state].label;
        cv.setAttribute("aria-label",label);bezel.title=label;
        bezel.dataset.state=state;
    }
    function draw(t){
      const c=cur,open=c.o,sf=Math.floor(t*24),tf=Math.floor(t*12);
      const ox=Math.round((hash(1,2,sf)-.5)*2*c.sh),oy=Math.round((hash(3,4,sf+7)-.5)*2*c.sh);
      const ixr=c.x*10,iyr=c.y*3.5,R=12;
      const fb=Math.min(1.5,c.fi*(.35+.65*Math.min(1,open))),tt=t*(.8+.3*c.fi);
      const P=curPal.map(a=>a.map(Math.round)),d=img.data,top=P.length-1;
      for(let y=0;y<H;y++)for(let x=0;x<W;x++){
        const dx=x-CX-ox,dy=y-CY-oy,ax=Math.abs(dx),ady=Math.abs(dy);
        let hh=ax<26?13*Math.pow(1-(ax/26)**2,.7)*open*(dy>0?.75:1):-1;
        if(hh>0&&dy<0)hh*=1-c.sl*.55*Math.pow(1-ax/26,.6);   // angry brow
        let v=0,idx=null;
        if(hh>0&&ady<hh-1){                                    // inside the eye
          const ex=dx-ixr,ey=(dy-iyr)*.95,dd=Math.hypot(ex,ey);
          if(Math.abs(ex)<Math.max(.75,(1.15+1.4*(1-Math.min(1,Math.abs(dy-iyr)/18)))*c.pw)&&Math.abs(dy-iyr)<18)idx=0; // slit pupil
          else if(dd<R-1.2){const a=Math.atan2(ey,ex);v=.95-.5*Math.pow(dd/R,1.2)+.09*Math.sin(a*16+t*.6)*(dd/R)}
          else if(dd<R)v=.16;
          else v=.2+.05*Math.sin(x*.5+t);
          v*=.45+.55*clamp((hh-1-ady)/5);
        }else if(hh>0&&ady<=hh)idx=0;                          // lid outline
        else if(open<.06&&ax<26&&dy===0)idx=2;                 // closed lid
        else{                                                  // flames
          const r=Math.hypot(dx/26,dy/15),a=Math.atan2(dy*1.5,dx);
          const f=(.16+.1*Math.sin(a*6+tt*4.2)+.07*Math.sin(a*11-tt*7.1)+.05*Math.sin(a*17+tt*10))*fb;
          const r0=.78,edge=1+f*2.4+c.fl*3.2;
          if(r>=r0&&r<edge)v=Math.pow(1-(r-r0)/(edge-r0),1.1)*(.55+.45*fb)+(hash(x,y,tf)-.5)*.16+c.fl*.2;
          else if(hash(x,y,Math.floor(t*3))<.004)idx=1;
          else idx=0;
        }
        if(idx===null)idx=Math.min(top,Math.floor(clamp(v)*top+BAY[y&3][x&3]));
        if(c.scan>.3&&Math.abs(x-c.sx)<.8)idx=Math.max(idx,3);  // scan beam
        const q=P[idx],o=(y*W+x)*4;
        d[o]=q[0];d[o+1]=q[1];d[o+2]=q[2];d[o+3]=255;
      }
      ctx.putImageData(img,0,0);
    }
    
    
    function schedule(){
        if(!disposed&&enabled&&intersecting&&!document.hidden&&ctx&&frame===null)frame=requestAnimationFrame(loop);
    }
    function stop(){
        if(frame!==null)cancelAnimationFrame(frame);
        frame=null;lastFrame=null;
    }
    function loop(ms){
        frame=null;
        if(disposed||!enabled||!intersecting||document.hidden)return;
        // Keep time frozen while the widget is collapsed/detached.
        if(!isNodeVisible()||cv.isConnected===false){lastFrame=null;schedule();return}
        syncTheme();
        const seconds=ms/1000,dt=lastFrame===null?1/24:Math.max(0,Math.min(.1,seconds-lastFrame));lastFrame=seconds;
        clock+=dt;acc+=dt;const t=clock;
        let S=STATES[state];
        if(t-c0>=S.clips[ci].d)playClip((ci+1)%S.clips.length);
        if(t>=nextBlink){
            if(["normal","scanning","vigilance","warning"].includes(state))act={t0:t,def:ACTIONS.blink};
            nextBlink=t+3+Math.random()*4;
        }
        const p={...DEF,fi:S.fi,...S.clips[ci].p(Math.max(0,t-c0))};
        if(fromP){const w=clamp((t-blendT0)/.5),e=w*w*(3-2*w);
            for(const key in p)if(typeof p[key]==="number"&&typeof fromP[key]==="number")p[key]=fromP[key]+(p[key]-fromP[key])*e;
            if(w>=1)fromP=null}
        lastP={...p};
        if(act){const u=(t-act.t0)/act.def.d;if(u>=1)act=null;else act.def.fn(u,p)}
        const k=r=>1-Math.exp(-dt*r);
        cur.o+=(p.o-cur.o)*k(p.o<cur.o?(t<slowUntil?4:p.ko):Math.min(14,p.ko*1.6));
        cur.x+=(p.x-cur.x)*k(p.kx);cur.y+=(p.y-cur.y)*k(8);
        cur.pw+=(p.pw-cur.pw)*k(10);cur.sl+=(p.sl-cur.sl)*k(10);
        cur.sh+=(p.sh-cur.sh)*k(5);cur.fi+=(p.fi-cur.fi)*k(3);
        cur.scan+=(p.scan-cur.scan)*k(6);cur.sx=p.sx;cur.fl+=(p.fl-cur.fl)*k(7);
        for(const key in cur)if(!Number.isFinite(cur[key]))cur[key]=key==="fi"?1:(DEF[key]??0);
        S.pal.forEach((col,i)=>col.forEach((v,j)=>{curPal[i][j]+=(v-curPal[i][j])*k(4)}));
        if(acc>=1/24){acc%=1/24;draw(t)}
        schedule();
    }
    const observer=typeof IntersectionObserver==="function"?new IntersectionObserver(entries=>{
        intersecting=entries.some(entry=>entry.isIntersecting);
        if(intersecting)schedule();else stop();
    }):null;
    observer?.observe(bezel);
    const visibility=()=>{if(document.hidden)stop();else schedule()};
    document.addEventListener("visibilitychange",visibility);
    function setEnabled(value){
        enabled=!!value;
        bezel.hidden=!enabled;
        bezel.style.display=enabled?"":"none";
        if(enabled){syncTheme();schedule()}else stop();
    }
    function destroy(){
        disposed=true;stop();observer?.disconnect();
        document.removeEventListener("visibilitychange",visibility);
        bezel.remove();
    }
    describe();schedule();
    return {element:bezel,setState,setEnabled,destroy};
}


// The raw canvas can extend under ComfyUI's overlay toolbar and splitters.
// The central panel represents the actually usable workflow area.
export function watchCanvasBounds(canvas) {
    const raw = canvas?.getBoundingClientRect?.();
    if (!raw) return null;
    const panel = document.getElementById?.("graph-canvas-panel");
    if (panel) {
        const rect = panel.getBoundingClientRect();
        return {
            left: Math.max(raw.left, rect.left),
            top: Math.max(raw.top, rect.top),
            right: Math.min(raw.right, rect.right),
            bottom: Math.min(raw.bottom, rect.bottom),
        };
    }
    // Older frontends may not expose the central splitter panel.
    const toolbar = document.querySelector?.('[data-testid="side-toolbar"], .side-tool-bar-container');
    const rect = toolbar?.getBoundingClientRect?.();
    if (rect && rect.right > rect.left && rect.bottom > rect.top) {
        const middle = (raw.left + raw.right) / 2;
        if ((rect.left + rect.right) / 2 < middle) {
            return {left: Math.max(raw.left, rect.right), top: raw.top, right: raw.right, bottom: raw.bottom};
        }
        return {left: raw.left, top: raw.top, right: Math.min(raw.right, rect.left), bottom: raw.bottom};
    }
    return raw;
}

// Floating eyes are kept outside LiteGraph's transformed DOM widgets. Only the
// first detached eye belonging to the active workflow occupies the corner.
const floatingEyes = new Set();
let floatingFrame = null, floatingPointer = null;
function pointerAt(event) {
    floatingPointer = {x: event.clientX, y: event.clientY};
    refreshFloatingEyes();
}
function pointerOutside(event) {
    if (event.relatedTarget == null) {
        floatingPointer = null;
        refreshFloatingEyes();
    }
}
function refreshFloatingEyes() {
    let occupied = false;
    for (const item of floatingEyes) {
        const bounds = !occupied && !document.hidden && item.isActive() ? item.canvasBounds() : null;
        const left = Math.max(0, bounds?.left ?? 0) + 2;
        const bottom = Math.min(window.innerHeight, bounds?.bottom ?? 0) - 48;
        const availableWidth = Math.min(window.innerWidth, bounds?.right ?? 0) - left - 16;
        const availableHeight = bottom - Math.max(0, bounds?.top ?? 0) - 16;
        const width = Math.min(224, availableWidth, (availableHeight - FLOATING_FRAME_Y) * 4 / 3 + FLOATING_FRAME_X);
        const active = !!bounds && width >= 100;
        occupied ||= active;
        if (!active) {
            item.visible = false;
            item.host.style.display = "none";
            continue;
        }
        const height = (width - FLOATING_FRAME_X) * 3 / 4 + FLOATING_FRAME_Y;
        const top = bottom - height;
        const pointer = floatingPointer;
        const hovered = !!pointer && pointer.x >= left && pointer.x <= left + width &&
            pointer.y >= top && pointer.y <= bottom;
        item.visible = !hovered;
        const style = item.host.style;
        style.display = "flex";
        style.left = `${left}px`;
        style.top = `${top}px`;
        style.width = `${width}px`;
        style.opacity = hovered ? "0" : "1";
    }
}
function floatingTick() {
    floatingFrame = null;
    refreshFloatingEyes();
    if (floatingEyes.size) floatingFrame = requestAnimationFrame(floatingTick);
}
function startFloating() {
    if (floatingFrame !== null) return;
    document.addEventListener("pointermove", pointerAt, {capture: true, passive: true});
    document.addEventListener("pointerout", pointerOutside, {capture: true, passive: true});
    floatingFrame = requestAnimationFrame(floatingTick);
}
function stopFloating() {
    if (floatingEyes.size) return;
    if (floatingFrame !== null) cancelAnimationFrame(floatingFrame);
    floatingFrame = null;
    floatingPointer = null;
    document.removeEventListener("pointermove", pointerAt, true);
    document.removeEventListener("pointerout", pointerOutside, true);
}

export function createFloatingWatchEye(element, linkedParent, isActive, canvasBounds) {
    const host = document.createElement("div");
    host.className = "cardbooru-floating-tamagotchi";
    host.style.cssText = "position:fixed;display:none;box-sizing:border-box;align-items:center;justify-content:center;pointer-events:none;z-index:1000;transition:opacity 120ms ease";
    const item = {host, isActive, canvasBounds, visible: false};
    let detached = false;
    function setDetached(value) {
        if (detached === !!value) return;
        detached = !!value;
        if (detached) {
            host.append(element);
            document.body.append(host);
            floatingEyes.add(item);
            refreshFloatingEyes();
            startFloating();
        } else {
            floatingEyes.delete(item);
            item.visible = false;
            linkedParent.append(element);
            host.remove();
            refreshFloatingEyes();
            stopFloating();
        }
    }
    function destroy() {
        floatingEyes.delete(item);
        item.visible = false;
        host.remove();
        refreshFloatingEyes();
        stopFloating();
    }
    return {setDetached, isVisible: () => detached && item.visible, destroy};
}
