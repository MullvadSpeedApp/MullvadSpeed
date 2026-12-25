import React, {useEffect, useRef, useState} from 'react';
import {LocateFixed, Minus, Plus} from 'lucide-react';
import maskUrl from '../App/Land.bin';
import './earth.css';

const W = 1440, H = 720, deg = Math.PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(v, b));
const shortest = x => ((x + 540) % 360 + 360) % 360 - 180;
const center = c => ({lon: (c?.lon ?? 126) + (c?.lon > 85 ? -14 : 12),
    lat: clamp((c?.lat ?? 31) - 7, -70, 70), zoom: 1});

// Four spatial scales of the bundled coastline, used for the bevel and its shadow.
let map;
function landTexture() {
    if (map) return map;
    const bytes = atob(maskUrl.slice(maskUrl.indexOf(',') + 1));
    const out = new Uint8Array(W*H*4), scratch = new Uint8Array(W*H);
    for (let i=0; i<scratch.length; i++)
        out[i*4] = (bytes.charCodeAt(i >> 3) & (128 >> (i & 7))) ? 255 : 0;
    for (let k=1; k<=3; k++) {
        const r=1<<(k-1), span=r*2+1;
        for (let y=0; y<H; y++) {
            let sum=0;
            const start=y*W;
            for (let i=-r; i<=r; i++) sum+=out[(start+(i+W)%W)*4+k-1];
            for (let x=0; x<W; x++) {
                scratch[start+x]=sum/span;
                sum+=out[(start+(x+r+1)%W)*4+k-1]-out[(start+(x-r+W)%W)*4+k-1];
            }
        }
        for (let x=0; x<W; x++) {
            let sum=0;
            for (let i=-r; i<=r; i++) sum+=scratch[Math.max(0,i)*W+x];
            for (let y=0; y<H; y++) {
                out[(y*W+x)*4+k]=sum/span;
                sum+=scratch[Math.min(H-1,y+r+1)*W+x]-scratch[Math.max(0,y-r)*W+x];
            }
        }
    }
    map=out;
    return out;
}

const shader = `
precision highp float;
varying vec2 p;
uniform sampler2D land;
uniform vec3 eye;
uniform float resolution;
uniform float shimmer;
const vec2 px = vec2(1.0 / 1440.0, 1.0 / 720.0);
vec2 coords(vec3 n) {
    float phi = asin(clamp(n.y*eye.x+n.z*eye.y,-1.0,1.0));
    float theta = atan(n.x,n.z*eye.x-n.y*eye.y)+eye.z;
    return vec2(.5+theta*.1591549431,.5-phi*.3183098862);
}
vec4 sampleLand(vec2 uv) {
    return texture2D(land,vec2(fract(uv.x),uv.y));
}
float bump(vec2 uv){
    vec4 m=sampleLand(uv);
    return dot(m,vec4(.14,.51,.27,.08));
}
float sq(float x){ return x*x; }
void main() {
    float d=length(p);
    if (d>1.0) discard;
    float z=sqrt(max(0.0,1.-d*d));
    vec3 n=vec3(p,z);
    float edge=1.0-z;
    vec2 uv=coords(n);
    vec4 m=sampleLand(uv);

    // A cool studio environment refracted through blue glass.
    vec3 reflection=reflect(vec3(0.,0.,-1.),n);
    float sky=clamp(.42+.56*n.y-.31*n.x,.0,1.);
    vec3 sea=mix(vec3(.095,.195,.66),vec3(.115,.64,.988),sky);
    sea+=vec3(-.03,.18,.055)*exp(-4.0*sq(n.x+.72)-6.0*sq(n.y-.14));
    sea=mix(sea,vec3(.37,.31,.92),.66*smoothstep(.12,1.04,n.x-.68*n.y));
    float glow=exp(-sq((n.y+.82+.23*n.x)*5.8));
    sea+=vec3(.045,.28,.16)*glow;
    float refraction=exp(-sq((reflection.y+.70-.3*reflection.x)*3.5));
    sea+=vec3(.028,.076,.081)*refraction;

    // Slight parallax on the reverse side of the transparent sphere.
    vec2 back=coords(vec3(.79*p,-sqrt(max(.0,1.-.6241*d*d))));
    sea+=sampleLand(back).a*vec3(.035,.052,.05)*smoothstep(.34,.96,d);
    float silhouette = smoothstep(.10,.885,dot(m,vec4(.43,.46,.11,0.)));
    float coast = clamp((m.a-m.r)*1.65,0.,1.);
    sea=sea*(1.-.28*coast)+vec3(0.,.09,.15)*coast;
    float shadow=sampleLand(uv+vec2(-1.7,-2.6)*px).b;
    sea*=1.-.40*shadow;

    // Moulded, translucent porcelain land, illuminated from the upper left.
    float bevel = bump(uv+px*vec2(1.25,1.65))-bump(uv-px*vec2(1.25,1.65));
    float light=clamp(dot(n,vec3(-.41,.68,.58))+.24,.0,1.);
    vec3 pearl=mix(vec3(.50,.72,.99),vec3(.91,.974,1.),light);
    pearl=mix(pearl,sea,.13);
    pearl+=vec3(.30,.25,.14)*bevel+.1*(1.-m.a);
    pearl+=vec3(.06,.08,.14)*(1.-m.b);
    vec3 color=mix(sea,pearl,silhouette);

    // Fresnel band, internal caustic, softboxes and grazing highlight.
    float soft=exp(-18.*sq(p.y-.67+.14*p.x+.21*p.x*p.x)-2.6*sq(p.x+.44));
    float white=exp(-120.*sq(p.y-.696+.02*shimmer-.12*p.x+.4*p.x*p.x)-4.*sq(p.x+.43));
    float under=exp(-sq((p.y+.85-.10*p.x-.32*p.x*p.x)*15.)-sq((p.x-.23)*2.));
    color=mix(color,vec3(1.),(.28*soft+.32*white+.28*under)*z);
    vec3 l=normalize(vec3(-.5+.10*shimmer,.80,.38));
    float spec=pow(max(.0,dot(reflection,l)),50.);
    float glint=pow(max(.0,dot(reflection,normalize(vec3(.5,-.8,-.9)))),42.);
    color=mix(color,vec3(1.),spec*.96);
    color+=vec3(.16,.28,.36)*glint;
    float side=.5+.5*dot(p,vec2(-.58,.814));
    color=mix(color,vec3(.49,.87,1.),smoothstep(.54,.96,edge)*(.5+.46*side));
    color+=vec3(.17,.20,.14)*exp(-sq((edge-.69)*12.))*(.2+.8*side);
    color+=vec3(.15,.32,.28)*exp(-sq((edge-.54)*18.))*(1.-side);
    color=mix(color,vec3(.99,1.,1.),.86*smoothstep(.83,.99,edge));
    float alpha=clamp((1.-d)*resolution,0.,1.);
    gl_FragColor=vec4(min(color,vec3(1.))*alpha,alpha);
}`;

function crystal(canvas) {
    const gl=canvas.getContext('webgl',{alpha:true, antialias:false, depth:false, stencil:false, powerPreference:'low-power'});
    if (!gl) return null;
    const program=gl.createProgram();
    const compile=(type,src)=>{
        const source=gl.createShader(type);
        gl.shaderSource(source,src);
        gl.compileShader(source);
        gl.attachShader(program,source);
        gl.deleteShader(source);
    };
    compile(gl.VERTEX_SHADER,'attribute vec2 pos; varying vec2 p; void main(){p=pos;gl_Position=vec4(pos,0.,1.);}');
    compile(gl.FRAGMENT_SHADER,shader);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program,gl.LINK_STATUS)) { gl.deleteProgram(program); return null; }
    gl.useProgram(program);
    const buf=gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER,buf);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1, 3,-1, -1,3]),gl.STATIC_DRAW);
    const pos=gl.getAttribLocation(program,'pos');
    gl.enableVertexAttribArray(pos);
    gl.vertexAttribPointer(pos,2,gl.FLOAT,false,0,0);
    const texture=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,texture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,W,H,0,gl.RGBA,gl.UNSIGNED_BYTE,landTexture());
    const eye=gl.getUniformLocation(program,'eye'), resolution=gl.getUniformLocation(program,'resolution');
    const shimmer=gl.getUniformLocation(program,'shimmer');
    return {
        draw(side,lat,lon,phase){
            if (canvas.width!==side) canvas.width=canvas.height=side;
            gl.viewport(0,0,side,side);
            gl.uniform3f(eye,Math.cos(lat),Math.sin(lat),lon);
            gl.uniform1f(resolution,side/2);
            gl.uniform1f(shimmer,Math.sin(phase*.00065));
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.drawArrays(gl.TRIANGLES,0,3);
        },
        dispose(){gl.deleteTexture(texture);gl.deleteBuffer(buf);gl.deleteProgram(program);}
    };
}

// Retain geographic projection and city hit-testing on devices without WebGL.
function software(canvas) {
    const ctx=canvas.getContext('2d'), data=landTexture();
    return {
        draw(size,lat,lon){
            const side=Math.min(680,size), r=side*.5, si=Math.sin(lat), co=Math.cos(lat);
            if (canvas.width!==side) canvas.width=canvas.height=side;
            const frame=ctx.createImageData(side,side), dst=frame.data;
            for (let j=0;j<side;j++) for(let i=0;i<side;i++){
                const x=(i+.5)/r-1,y=1-(j+.5)/r;
                if(x*x+y*y>1)continue;
                const z=Math.sqrt(1-x*x-y*y);
                const u=(Math.atan2(x,z*co-y*si)+lon)/deg, v=Math.asin(clamp(y*co+z*si,-1,1))/deg;
                const idx=(Math.floor((u+540)%360*4)+Math.min(H-1,Math.floor((90-v)*4))*W)*4;
                const m=(.55*data[idx]+.45*data[idx+1])/255;
                const a=4*(i+side*j), l=clamp(.42+.53*y-.3*x,0,1), edge=(1-z)**3;
                const light=clamp(.27+.58*z+.62*y-.5*x,0,1);
                const relief=1-.24*data[idx+2]/255;
                const specular=Math.max(0,1-9*(1.65*(y-.58)**2+(x+.31)**2))**3;
                const lightBlue=Math.max(0,1-5*(y+.82+.16*x)**2)**4;
                const sea=(1-m)*relief;
                dst[a]=(46+7*l)*sea+(104+108*light)*m+156*edge+49*specular;
                dst[a+1]=(58+113*l)*sea+(143+97*light)*m+152*edge+30*specular+34*lightBlue;
                dst[a+2]=(176+77*l)*sea+254*m+62*edge+45*lightBlue;
                dst[a+3]=255;
            }
            ctx.putImageData(frame,0,0);
        }, dispose(){}
    };
}

function orbit(ctx,x,y,r,t) {
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(-.37);
    const a=r*1.15, b=r*.358;
    const cut=Math.acos(Math.sqrt((r*r-b*b)/(a*a-b*b)));
    ctx.beginPath();
    ctx.ellipse(0,0,a,b,0,-cut,Math.PI+cut);
    const wire=ctx.createLinearGradient(-a,0,a,0);
    wire.addColorStop(0,'rgba(58,124,242,.44)');
    wire.addColorStop(.18,'rgba(230,251,255,.47)');
    wire.addColorStop(.5,'rgba(247,254,255,.84)');
    wire.addColorStop(.84,'rgba(234,254,255,.46)');
    wire.addColorStop(1,'rgba(70,141,237,.55)');
    ctx.strokeStyle=wire;
    ctx.lineWidth=1;
    ctx.stroke();
    const p=(t*.00026+1.1)%(Math.PI*2);
    if (p < Math.PI+cut || p > 2*Math.PI-cut) {
        const ax=a*Math.cos(p), ay=b*Math.sin(p);
        ctx.shadowColor='#7fdbff';ctx.shadowBlur=9;
        ctx.fillStyle='#fff';
        ctx.beginPath();ctx.arc(ax,ay,2.6,0,2*Math.PI);ctx.fill();
    }
    ctx.restore();
}

function dot(ctx,p,main,hover,t) {
    ctx.save();ctx.translate(p.x,p.y);
    if (main || hover) {
        ctx.strokeStyle='rgba(248,255,255,.95)';
        ctx.fillStyle='rgba(35,124,255,.28)';
        ctx.lineWidth=1.2;
        ctx.beginPath();ctx.arc(0,0,12,0,2*Math.PI);ctx.fill();ctx.stroke();
        const cycle=(t%2600)/2600;
        ctx.strokeStyle='rgba(249,255,255,'+(.75*(1-cycle))+')';
        ctx.beginPath();ctx.arc(0,0,12+cycle*16,0,2*Math.PI);ctx.stroke();
    }
    ctx.shadowColor='rgba(15,49,146,.72)';ctx.shadowBlur=main?12:4;
    ctx.fillStyle=main?'#196eff':hover?'#04b8f1':'#286ad8';
    ctx.strokeStyle='#fff';ctx.lineWidth=main?2.6:hover?2:1.45;
    ctx.beginPath();ctx.arc(0,0,main?6.7:hover?5:3.1,0,2*Math.PI);ctx.fill();ctx.stroke();
    ctx.restore();
}

export default function Earth({cities=[],active,onCity,busy=false,reduced=false}) {
    const root=useRef(), face=useRef(), marks=useRef(), badge=useRef(), fallback=useRef();
    const controls=useRef(null), live=useRef({}), [label,setLabel]=useState(null);
    live.current={cities,active,onCity,busy,reduced};
    useEffect(()=>{
        const box=root.current, globe=face.current, scene=marks.current;
        const ctx=scene.getContext('2d');
        let gl=crystal(globe), renderer=gl || software(fallback.current);
        globe.hidden=!gl; fallback.current.hidden=!!gl;
        let focused=active?.key, pose=center(active), goal={...pose};
        let visible=true, raf=0, last=0, anim=0, dirty=true, oldLabel='', width=0, height=0;
        let drag=null, hover=null, points=[], paused=false, moving=false, idle=0, alive=true;
        let oldAngle='', lastScale=0;
        const wake=()=>{ if(alive&&!document.hidden&&visible&&!raf) raf=requestAnimationFrame(draw); };
        function refresh() { dirty=true; wake(); }
        function lost(event) {
            event.preventDefault();
            globe.hidden=true; fallback.current.hidden=false;
            renderer=software(fallback.current); gl=null; oldAngle=''; refresh();
        }
        function restored(){
            gl=crystal(globe);
            if (gl) {
                renderer=gl;globe.hidden=false;fallback.current.hidden=true;
                oldAngle=''; refresh();
            }
        }
        function resize(){
            width=box.clientWidth; height=box.clientHeight;
            const scale=Math.min(2,window.devicePixelRatio||1);
            if(width>0 && height>0) {
                scene.width=Math.round(width*scale);scene.height=Math.round(height*scale);
                ctx.setTransform(scale,0,0,scale,0,0);
                lastScale=scale;
            }
            refresh();
        }
        function draw(now){
            raf=0;
            if (!width || !height || !visible || document.hidden) return;
            const {cities,active,busy,reduced}=live.current;
            const loops=!reduced && !!gl && !drag;
            if (Math.min(2,window.devicePixelRatio||1)!==lastScale) resize();
            if (!dirty && !moving && now-last<(busy?32:46)) { if(loops)wake(); return; }
            const dt=Math.min(80,now-last||16);
            last=now;dirty=false;
            if (!reduced) anim+=dt;
            const k=(reduced||drag) ? 1 : 1-Math.exp(-dt/97);
            pose.lon=shortest(pose.lon+shortest(goal.lon-pose.lon)*k);
            pose.lat+=(goal.lat-pose.lat)*k;
            pose.zoom+=(goal.zoom-pose.zoom)*k;
            moving=Math.abs(shortest(goal.lon-pose.lon))+Math.abs(goal.lat-pose.lat)+Math.abs(goal.zoom-pose.zoom)*10>.012;
            if(!moving)pose={...goal};
            if(loops && !paused && !moving && !hover && pose.zoom<=1) idle+=dt;
            const lon=(pose.lon+2.9*Math.sin(idle*.00031))*deg;
            const lat=(pose.lat+1.1*Math.sin(idle*.00024))*deg;
            const r=Math.min(width*.415,height*.436)*pose.zoom;
            const x=width*.5,y=height*.476;
            const side=Math.round(Math.min(gl?1152:(drag||moving?288:750),r*2*Math.max(1.38,lastScale)));
            const key=[side,r.toFixed(1),lat.toFixed(5),lon.toFixed(5)].join('/');
            if(key!==oldAngle){
                oldAngle=key;
                const layer=gl?globe:fallback.current;
                layer.style.cssText='left:'+(x-r)+'px;top:'+(y-r)+'px;width:'+2*r+'px;height:'+2*r+'px';
                renderer.draw(Math.max(8,side),lat,lon,idle);
            }
            ctx.clearRect(0,0,width,height);
            orbit(ctx,x,y,r,anim);
            const si=Math.sin(lat), co=Math.cos(lat);
            points=[];
            for(const city of cities){
                const a=city.lat*deg, b=city.lon*deg-lon, u=Math.cos(a)*Math.cos(b), v=Math.sin(a);
                if (u*co+v*si < .04) continue;
                const px=x+r*Math.cos(a)*Math.sin(b), py=y-r*(v*co-u*si);
                if (px<3||px>width-3||py<3||py>height-3)continue;
                points.push({city,x:px,y:py});
            }
            let current,hot;
            for(const p of points) {
                if (p.city.key===active?.key) current=p;
                else if (p.city.key!==hover) dot(ctx,p,false,false,anim);
                if(p.city.key===hover)hot=p;
            }
            const target=drag||moving?null:(hot||current);
            const labelKey=target?[target.city.key,target.city.name,target.city.count,!!hot].join('/'):'';
            if (oldLabel!==labelKey){
                oldLabel=labelKey;
                setLabel(target?{...target.city,detail:!!hot}:null);
            }
            if (target && badge.current) {
                const bw=Math.min(178,width*.47,Math.max(110,74+target.city.name.length*15)), bh=hot?54:40;
                const right=target.x+bw+30<width-7;
                const top=target.y>bh+38;
                const bx=clamp(target.x+(right?27:-bw-27),6,width-bw-6);
                const by=clamp(target.y+(top?-bh-28:28),4,height-bh-4);
                badge.current.style.cssText='width:'+bw+'px;height:'+bh+'px;transform:translate3d('+bx+'px,'+by+'px,0)';
                ctx.beginPath();ctx.moveTo(target.x,target.y);ctx.lineTo(right?bx+9:bx+bw-9,top?by+bh-9:by+9);
                ctx.lineWidth=1.6;ctx.strokeStyle='rgba(255,255,255,.9)';ctx.stroke();
            }
            if(current)dot(ctx,current,true,false,anim);
            if(hot && hot!==current)dot(ctx,hot,false,true,anim);
            if (loops||moving) wake();
        }
        function nearby(e){
            const rect=scene.getBoundingClientRect();
            let best=null, min=13;
            for(const p of points){
                const d=Math.hypot(p.x+rect.left-e.clientX,p.y+rect.top-e.clientY);
                if(d<min){min=d;best=p.city;}
            }
            return best;
        }
        function start(e){
            if (drag||e.button!==0) return;
            scene.focus({preventScroll:true});
            scene.setPointerCapture(e.pointerId);
            drag={id:e.pointerId,x:e.clientX,y:e.clientY,lon:pose.lon,lat:pose.lat,key:nearby(e)?.key,changed:false};
            hover=null;goal={...pose};
        }
        function move(e){
            if (drag){
                if (drag.id!==e.pointerId) return;
                const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
                if (!drag.changed && Math.hypot(dx,dy)<4) return;
                drag.changed=true;
                const factor=66/(Math.min(width*.415,height*.436)*pose.zoom);
                goal.lon=shortest(drag.lon-dx*factor);goal.lat=clamp(drag.lat+dy*factor,-86,86);
                refresh();
            }else{
                const key=nearby(e)?.key ?? null;
                if(key!==hover){hover=key;scene.style.cursor=key?'pointer':'';refresh();}
            }
        }
        function finish(e){
            if(!drag||e.pointerId!==drag.id)return;
            const selected=e.type==='pointerup'&&!drag.changed && drag.key?nearby(e):null;
            const key=drag.key;
            drag=null;
            if(scene.hasPointerCapture(e.pointerId))scene.releasePointerCapture(e.pointerId);
            refresh();
            if(selected?.key && selected.key===key)live.current.onCity(selected);
        }
        function leave(){if(!drag){hover=null;scene.style.cursor='';refresh();}}
        function command(action){
            hover=null;
            if(action==='home'){goal=center(live.current.active);idle=0;}
            else if(action==='+'||action==='-')goal.zoom=clamp(goal.zoom*(action==='+'?1.22:1/1.22),.72,3.3);
            else if(action==='ArrowUp'||action==='ArrowDown')goal.lat=clamp(goal.lat+(action==='ArrowUp'?9:-9),-86,86);
            else goal.lon=shortest(goal.lon+(action==='ArrowLeft'?-10:10));
            refresh();
        }
        function key(e){
            if (e.ctrlKey||e.altKey||e.metaKey)return;
            if(['Home','+','=','-','ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)){
                e.preventDefault();command(e.key==='Home'?'home':e.key==='='?'+':e.key);
            }
        }
        function wheel(e){
            if(e.ctrlKey || !e.deltaY || drag)return;
            if (box.clientHeight<350 && document.documentElement.scrollHeight>window.innerHeight && document.activeElement!==scene)return;
            e.preventDefault();command(e.deltaY<0?'+':'-');
        }
        const enter=()=>{paused=true;};
        const exit=()=>{paused=false;leave();};
        const visibility=()=>{
            if(!visible||document.hidden){cancelAnimationFrame(raf);raf=0;last=0;}
            else {resize();refresh();}
        };
        const observer=new ResizeObserver(resize);
        const intersection=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;visibility();});
        const events=[[scene,'pointermove',move],[scene,'pointerdown',start],[scene,'pointerup',finish],
            [scene,'pointercancel',finish],[scene,'lostpointercapture',finish],[scene,'keydown',key],[scene,'wheel',wheel],
            [box,'pointerenter',enter],[box,'pointerleave',exit],[document,'visibilitychange',visibility],
            [globe,'webglcontextlost',lost],[globe,'webglcontextrestored',restored],[window,'resize',resize]];
        for(const [el,name,fn] of events)el.addEventListener(name,fn,{passive:false});
        controls.current={command,update(){
            if(focused!==live.current.active?.key){focused=live.current.active?.key;command('home');}
            refresh();
        }};
        observer.observe(box);intersection.observe(box);
        resize();
        return ()=>{
            alive=false;controls.current=null;
            observer.disconnect();intersection.disconnect();cancelAnimationFrame(raf);
            for(const [el,name,fn] of events)el.removeEventListener(name,fn);
            renderer.dispose();
        };
    },[]);
    useEffect(()=>{controls.current?.update();},[cities,active,busy,reduced]);
    return <div ref={root} className="ms-earth">
        <div className="ms-earth-shadow"/>
        <canvas ref={face} className="ms-earth-glass" aria-hidden="true"/>
        <canvas ref={fallback} className="ms-earth-glass" aria-hidden="true" hidden/>
        <canvas ref={marks} tabIndex={0} className="ms-earth-marks" aria-label="全球节点。拖动或使用箭头旋转，滚轮或加减键缩放，Home 定位当前出口。"/>
        <button ref={badge} type="button" className="ms-earth-tag" hidden={!label}
            onClick={()=>{const city=cities.find(c=>c.key===label?.key);if(city)onCity(city);}}>
            {!!label && <><span><b>{label.name}</b> <em>{label.code}</em></span>
                {label.detail && <small>{label.count} 个节点　›</small>}</>}
        </button>
        <div className="ms-earth-tools">
            {[[Plus,'+','放大'],[Minus,'-','缩小'],[LocateFixed,'home','定位当前出口']].map(([Icon,id,title])=>
                <button type="button" key={id} aria-label={title} title={title}
                    onClick={()=>controls.current?.command(id)}><Icon size={17} strokeWidth={1.8}/></button>)}
        </div>
    </div>;
}
