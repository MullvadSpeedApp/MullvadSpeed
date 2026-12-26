import { icons } from './layout.mjs'
import React, {useEffect, useRef, useState} from 'react';
import {LocateFixed, Minus, Plus} from 'lucide-react';
import maskUrl from '../App/Land.bin';
import './earth.css';
import {countryLayer,hitCountry,groupForKey} from './CountryLayer.mjs';
const countryNames=new Intl.DisplayNames(['zh-CN'],{type:'region'});

const W = 1440, H = 720, deg = Math.PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(v, b));
const shortest = x => ((x + 540) % 360 + 360) % 360 - 180;
const center = c => ({lon: (c?.lon ?? 126) + (c?.lon > 85 ? -18 : 17),
    lat: clamp((c?.lat ?? 31) - 11, -70, 70), zoom: 1});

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

// Static points of warm light for the night material. These are painted
// clusters, independent of the actual relay markers and of network activity.
let lights;
function nightTexture() {
    if (lights) return lights;
    const mask=landTexture(), out=new Uint8Array(W*H*2);
    let seed=17;
    const random=()=>((seed=Math.imul(seed,1664525)+1013904223|0)>>>0)/4294967296;
    const centers=[
        [139,36,8],[135,35,5],[136,35],[141,43],[130,34],[127,37,6],[129,35],
        [122,31,7],[120,30,5],[121,25,4],[120,23],[114,23,8],[117,24],[119,32],
        [116,40,5],[117,37],[114,34,4],[114,30],[108,34],[104,30,4],[106,29],[113,28],
        [121,15,4],[106,21],[106,11],[100,14,5],[101,3],[103,1],[107,-7,7],[111,-7],
        [77,29,8],[81,26,7],[85,25,4],[88,23,6],[90,24,4],[73,19,6],[73,23,4],
        [77,13,4],[78,17],[80,13],[76,10],[74,31,6],[67,25],[51,36,4],[44,33],
        [29,41,5],[31,30,5],[34,32],[55,25],[46,25],[37,55,5],[30,60],[30,50],
        [18,52,4],[13,52,4],[11,48,4],[7,51,6],[5,52,5],[4,50,4],[16,48],[23,38],
        [0,51,6],[-2,53,5],[-4,56],[-6,53],[2,49,6],[5,45],[9,45,6],[12,42],[15,41],
        [-4,40,4],[2,41],[-9,39],[18,59],[12,56],[11,60],[25,60],
        [-74,41,8],[-71,42,4],[-75,40,5],[-77,39,5],[-80,41],[-84,34,5],[-80,26,5],
        [-80,44,5],[-74,46],[-83,42,4],[-88,42,6],[-93,45],[-90,39],[-97,33,5],[-95,30,5],
        [-118,34,7],[-122,38,5],[-122,47,4],[-123,49],[-112,33],[-115,36],[-104,40],
        [-99,19,7],[-74,5],[-77,-12],[-46,-23,6],[-43,-23,4],[-58,-35,5],[-70,-33],
        [3,7,4],[28,-26,4],[18,-34],[36,-1],[-7,33],[151,-34,5],[145,-38,4],[153,-27],[115,-32],[174,-37]
    ];
    for (const [lon,lat,k=3] of centers) {
        const cx=(lon+180)*4, cy=(90-lat)*4, slant=random()-.5;
        for (let i=0;i<k*16;i++) {
            const range=random()**1.8, a=random()*Math.PI*2;
            const dx=Math.sin(a)*range*k*3.4;
            const x=Math.round(cx+dx), y=Math.round(cy+Math.cos(a)*range*k*1.9+slant*dx);
            const p=x+y*W;
            if (!mask[p*4]) continue;
            out[p*2]=Math.max(out[p*2],(111+random()*144)*(1-.65*range));
            for (let j=-3;j<=3;j++) for (let h=-3;h<=3;h++) {
                const u=(p+j*W+h)*2+1;
                out[u]=Math.min(255,out[u]+Math.floor((43-4*(h*h+j*j))*.7)*(h*h+j*j<=10));
            }
        }
    }
    return lights=out;
}

const shader = `
precision highp float;
varying vec2 p;
uniform sampler2D land;
uniform sampler2D glow;
uniform vec3 eye;
uniform float resolution;
uniform bool night;
const vec2 px=vec2(1./1440.,1./720.);
vec4 sampleLand(vec2 uv) {
    return texture2D(land,vec2(fract(uv.x),uv.y));
}
float bump(vec2 uv){
    return dot(sampleLand(uv),vec4(.12,.53,.30,.05));
}
void main() {
    float d=length(p);
    if (d>1.) discard;
    float z=sqrt(max(0.,1.-d*d));
    vec3 n=vec3(p,z);
    float phi=asin(clamp(n.y*eye.x+n.z*eye.y,-1.,1.));
    float theta=atan(n.x,n.z*eye.x-n.y*eye.y)+eye.z;
    vec2 uv=vec2(fract(.5+theta*.1591549431),.5-phi*.3183098862);
    vec4 m=sampleLand(uv);
    float cover=smoothstep(.09,.91,dot(m,vec4(.42,.48,.10,0.)));
    vec2 stepUV=vec2(1.24,1.64)*px;
    float bevel=bump(uv+stepUV)-bump(uv-stepUV);
    float shadow=sampleLand(uv-stepUV*1.8).b;
    float coast=clamp(m.a-cover,0.,1.);
    float sun=dot(n,vec3(-.49,.67,.55));
    float side=clamp(.5+.5*dot(p,vec2(-.55,.835)),.0,1.);
    float edge=1.-z;
    float rim=edge*edge;
    // Two soft light sources reflected by water. The land stays satin.
    float skylight=pow(max(0.,dot(n,vec3(.43,.55,.7117))),9.);
    float glint=pow(max(0.,dot(n,vec3(-.613,.768,.185))),19.);
    float bounce=smoothstep(.53,.99,1.-side)*rim;
    float noise=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
    vec3 sea,stone,color;
    if (night) {
        // Warm stone pinlights and a cool, broad, grazing key.
        float wash=smoothstep(.15,.98,side)*smoothstep(.05,1.,edge);
        float light=smoothstep(-.45,1.,sun);
        sea=mix(vec3(.013,.022,.034),vec3(.067,.099,.129),light);
        sea+=vec3(.064,.089,.115)*skylight;
        sea+=vec3(.102,.152,.174)*wash;
        sea*=1.-shadow*.52;
        stone=mix(vec3(.078,.091,.100),vec3(.214,.269,.294),light);
        stone+=vec3(.15,.192,.206)*wash+vec3(.086,.096,.104)*bevel;
        color=mix(sea,stone,cover);
        vec4 lamps=texture2D(glow,uv);
        float gold=(lamps.r*1.42+lamps.a*.24)*smoothstep(.06,.38,z);
        color+=vec3(1.,.658,.302)*gold;
        color+=vec3(.33,.42,.51)*rim*rim*(.14+.86*side);
        color+=vec3(.40,.44,.45)*glint*edge+vec3(.115,.097,.079)*bounce;
        color+=.011*noise;
    } else {
        // A matte silver casting with a narrow bevel and a projected coast shadow.
        float light=clamp(.41+.60*sun,0.,1.);
        sea=mix(vec3(.359,.466,.510),vec3(.775,.844,.865),light);
        sea+=vec3(.151,.142,.131)*skylight;
        sea+=vec3(.063,.067,.065)*smoothstep(.45,1.,-p.y);
        sea-=vec3(.172,.156,.151)*(shadow+.36*coast);
        stone=mix(vec3(.716,.764,.767),vec3(.994,.988,.965),light);
        stone+=vec3(.204,.198,.183)*bevel;
        // Staggered pin engraving with constant longitudinal spacing per parallel.
        float row=uv.y*174.;
        float cols=max(4.,floor(348.*cos((floor(row)+.5-87.)*.01805513)));
        vec2 spot=fract(vec2(uv.x*cols+.5*mod(floor(row),2.),row))-.5;
        float pattern=(1.-smoothstep(.045,.178,length(spot)))*smoothstep(.20,.76,z)
                     *smoothstep(85.,222.,resolution)*m.b;
        stone-=vec3(.157,.137,.131)*pattern;
        color=mix(sea,stone,cover);
        color=mix(color,vec3(.873,.922,.934),rim*(.48+.28*side));
        color+=vec3(.117,.112,.107)*rim*rim+vec3(.138,.136,.115)*glint*edge;
        color+=vec3(.086,.065,.044)*bounce;
        color+=.012*noise;
    }
    float alpha=clamp((1.-d)*resolution,0.,1.);
    gl_FragColor=vec4(clamp(color,0.,1.)*alpha,alpha);
}`;

function relief(canvas) {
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
    const texture=gl.createTexture(), lamps=gl.createTexture();
    gl.uniform1i(gl.getUniformLocation(program,'glow'),1);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D,lamps);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.LUMINANCE_ALPHA,W,H,0,gl.LUMINANCE_ALPHA,gl.UNSIGNED_BYTE,nightTexture());
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D,texture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,W,H,0,gl.RGBA,gl.UNSIGNED_BYTE,landTexture());
    const eye=gl.getUniformLocation(program,'eye'), resolution=gl.getUniformLocation(program,'resolution');
    const night=gl.getUniformLocation(program,'night');
    return {
        draw(side,lat,lon,dark){
            if (canvas.width!==side) canvas.width=canvas.height=side;
            gl.viewport(0,0,side,side);
            gl.uniform3f(eye,Math.cos(lat),Math.sin(lat),lon);
            gl.uniform1f(resolution,side/2);
            gl.uniform1i(night,dark ? 1 : 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.drawArrays(gl.TRIANGLES,0,3);
        },
        dispose(){gl.deleteTexture(lamps);gl.deleteTexture(texture);gl.deleteBuffer(buf);gl.deleteProgram(program);}
    };
}

// The same geographic projection, relief and lights on devices without WebGL.
function software(canvas) {
    const ctx=canvas.getContext('2d'), data=landTexture(), lamps=nightTexture();
    let frame;
    return {
        draw(size,lat,lon,dark){
            const side=Math.min(710,size), r=side*.5, si=Math.sin(lat), co=Math.cos(lat);
            if (canvas.width!==side) canvas.width=canvas.height=side;
            if(frame?.width!==side)frame=ctx.createImageData(side,side);
            const dst=frame.data;
            for (let j=0;j<side;j++) for(let i=0;i<side;i++){
                const x=(i+.5)/r-1,y=1-(j+.5)/r;
                if(x*x+y*y>1)continue;
                const z=Math.sqrt(Math.max(0,1-x*x-y*y));
                const u=(Math.atan2(x,z*co-y*si)+lon)/deg, v=Math.asin(clamp(y*co+z*si,-1,1))/deg;
                const idx=(Math.floor((u+540)%360*4)+Math.min(H-1,Math.floor((90-v)*4))*W)*4;
                const m=(.51*data[idx]+.49*data[idx+1])/255;
                const a=4*(i+side*j), sun=-.49*x+.67*y+.55*z;
                const rim=(1-z)**2;
                const bevel=((data[idx+W*4+4+1]??0)-(data[idx-W*4-4+1]??0))/255;
                const shadow=(data[idx-4*(W*3+2)+2]??0)/255;
                const sideKey=.5+.5*(-.55*x+.835*y);
                const windowLight=Math.max(0,.43*x+.55*y+.7117*z);
                const fourth=windowLight*windowLight*windowLight*windowLight;
                const sky=fourth*fourth*windowLight*(1-m);
                if(dark){
                    const l=clamp((sun+.45)*.69,0,1), wash=rim*sideKey;
                    const gold=(1.22*lamps[idx/2]+.184*lamps[idx/2+1])*clamp((z-.06)*3.125,0,1);
                    const moon=rim*rim*(.2+.8*sideKey);
                    dst[a]=(3+14*l+25*wash)*(1-m)+(20+35*l+22*bevel+37*wash)*m+gold+84*moon+16*sky;
                    dst[a+1]=(6+19*l+39*wash)*(1-m)+(23+46*l+24*bevel+49*wash)*m+.658*gold+107*moon+23*sky;
                    dst[a+2]=(9+24*l+44*wash)*(1-m)+(25+50*l+27*bevel+53*wash)*m+.302*gold+130*moon+29*sky;
                } else {
                    const l=clamp(.41+.60*sun,0,1), blend=rim*(.44+.45*sideKey);
                    const s=clamp((-y-.45)*1.81,0,1)*16-39*shadow;
                    dst[a]=((92+106*l+s)*(1-m)+(183+71*l+51*bevel)*m+39*sky)*(1-blend)+223*blend+30*rim*rim;
                    dst[a+1]=((119+96*l+s)*(1-m)+(195+57*l+50*bevel)*m+36*sky)*(1-blend)+235*blend+29*rim*rim;
                    dst[a+2]=((130+91*l+s)*(1-m)+(196+50*l+46*bevel)*m+33*sky)*(1-blend)+238*blend+27*rim*rim;
                }
                dst[a+3]=255;
            }
            ctx.putImageData(frame,0,0);
        }, dispose(){}
    };
}

// A finite location cue on arrival. No continuous map redraws for an idle connection.
function dot(ctx,p,main,hover,dark,pulse=1) {
    const ink=dark?'#f2c780':'#02624e';
    ctx.save();ctx.translate(p.x,p.y);
    if (main || hover) {
        if(pulse<1){
            ctx.globalAlpha=(1-pulse)*(1-pulse);
            ctx.strokeStyle=dark?'#ffe1ae':'#006e5b';
            ctx.lineWidth=1.45;
            ctx.beginPath();ctx.arc(0,0,11+19*(1-(1-pulse)**2),0,2*Math.PI);ctx.stroke();
            ctx.globalAlpha=1;
        }
        ctx.fillStyle=dark?'#ffd29118':'#2368561a';
        ctx.strokeStyle=dark?'#fed190b5':'#07574790';
        ctx.lineWidth=.95;
        ctx.beginPath();ctx.arc(0,0,(main?11:8)+(1-pulse)*2.6,0,2*Math.PI);ctx.fill();ctx.stroke();
        ctx.shadowColor=dark?'#ffc370b0':'#00574099';ctx.shadowBlur=7;
    }
    const depth=.45+.55*p.z;
    ctx.globalAlpha=main||hover?1:Math.min(1,.45+depth*.66);
    ctx.fillStyle=main||hover?ink:dark?'#d3e3e2':'#436863';
    ctx.strokeStyle=dark?'#132020':'#fff';
    ctx.lineWidth=main?2.1:hover?1.65:1.1;
    ctx.beginPath();ctx.arc(0,0,main?5.8:hover?4.6:1.35+1.55*depth,0,2*Math.PI);ctx.fill();ctx.stroke();
    if(main||hover){
        ctx.fillStyle='#ffffff86';
        ctx.shadowBlur=0;
        ctx.beginPath();ctx.arc(-1.2,-1.65,1,0,Math.PI*2);ctx.fill();
    }
    ctx.restore();
}

export default function Earth({cities=[],active,onCity,locked,camera,preview,region,selectedCountry,onCountry,onNearby,onClear,reduced=false,dark=false}) {
    const raised=useRef(), hint=useRef(), lens=useRef();
    const root=useRef(), face=useRef(), marks=useRef(), badge=useRef(), fallback=useRef();
    const controls=useRef(null), live=useRef({}), [label,setLabel]=useState(null);
    live.current={cities,active,onCity,locked,preview,region,selectedCountry,onCountry,onNearby,onClear,reduced,dark};
    useEffect(()=>{
        const box=root.current, globe=face.current, scene=marks.current;
        const ctx=scene.getContext('2d'), plate=countryLayer(raised.current), tip=hint.current;
        let country=null, countryPoint=null, hintKey=''
        function landAt(at) {
            if(leaving||live.current.locked)return null
            return hitCountry(at,width*.5,height*.486,radius(),pose)
        }
        function clearCountry(){
            country=null;countryPoint=null;tip.hidden=true;delete scene.dataset.hoverCountry;
        }
        function showCountry(code,at){
            if(!code){clearCountry();return}
            country=code;countryPoint=at
            scene.dataset.hoverCountry=code
        }
        function describeCountry(){
            if(!countryPoint||!country||hover||drag||moving||live.current.locked){tip.hidden=true;return}
            const local=live.current.cities.filter(c=>groupForKey(c.key)===country)
            const count=local.reduce((n,c)=>n+c.count,0)
            const key=country+'-'+count+'-'+local.length
            if(key!==hintKey){
                tip.children[0].textContent=country==='cn'?'中国':local[0]?.country||countryNames.of(country.toUpperCase())
                tip.children[1].textContent=count?local.length+' 个城市 · '+count+' 个节点':'暂无可用节点'
                hintKey=key
            }
            tip.hidden=false
            const tx=clamp(countryPoint.x-tip.offsetWidth/2,6,width-tip.offsetWidth-6)
            const ty=countryPoint.y>tip.offsetHeight+29?countryPoint.y-tip.offsetHeight-23:countryPoint.y+18
            tip.style.transform='translate3d('+Math.round(tx)+'px,'+Math.round(ty)+'px,0)'
        }
        let gl=relief(globe), renderer=gl || software(fallback.current);
        globe.hidden=!gl; fallback.current.hidden=!!gl;
        let focused=active?.key;
        const saved=camera.current?.active===focused?camera.current:null;
        let pose=saved?.pose||center(active), goal={...pose};
        let chosen=saved?.label, beforeSearch=null, previewKey, leaving=false;
        let visible=true, raf=0, last=0, oldLabel='', width=0, height=0;
        let arrival=!!active, pulseAt=-Infinity, lastBox='';
        let drag=null, hover=null, points=[], moving=false, alive=true;
        let drop=0,bridge=null,pointer=null;
        let oldAngle='', lastScale=0, focus=null, oldPosition='';
        const radius=()=>Math.min(width*.426,height*.465)*pose.zoom;
        const cityView=c=>({lon:c.lon,lat:clamp(c.lat,-86,86),zoom:Math.max(1,(beforeSearch||pose).zoom)});
        function flyTo(next) {
            clearHover();
            goal=next;
            arrival=true;
            const travel=Math.hypot(shortest(goal.lon-pose.lon),goal.lat-pose.lat,(goal.zoom-pose.zoom)*45);
            focus=travel>1?{...pose,elapsed:0,duration:194+Math.min(345,travel*2.8)}:null;
            refresh();
        }
        function hold(){clearTimeout(drop);drop=0;}
        function clearHover(){
            hold();clearCountry();hover=null;bridge=null;pointer=null;scene.style.cursor='';
        }
        function remember(c) {
            // Snapshot only the map inside this window. No location history on disk.
            leaving=true;
            const visible=points.some(p=>p.city.key===c.key);
            const position=(beforeSearch||!visible)?cityView(c):{...pose};
            camera.current={active:focused,pose:position,label:c.key};
        }
        function previewCity(key) {
            if(key===previewKey||leaving)return;
            const city=live.current.cities.find(c=>c.key===key);
            previewKey=city?.key;
            if(city){
                beforeSearch??={...pose};
                flyTo(cityView(city));
            }else if(beforeSearch){
                flyTo(beforeSearch);
                beforeSearch=null;
            }
        }
        const wake=()=>{ if(alive&&!document.hidden&&visible&&!raf) raf=requestAnimationFrame(draw); };
        function refresh() { wake(); }
        function lost(event) {
            event.preventDefault();
            globe.hidden=true; fallback.current.hidden=false;
            renderer=software(fallback.current); gl=null; oldAngle=''; refresh();
        }
        function restored(){
            gl=relief(globe);
            if (gl) {
                renderer=gl;globe.hidden=false;fallback.current.hidden=true;
                oldAngle=''; refresh();
            }
        }
        function resize(){
            width=scene.clientWidth; height=scene.clientHeight;
            const scale=Math.min(2,window.devicePixelRatio||1);
            if(width>0 && height>0) {
                plate.resize(width,height,scale);
                scene.width=Math.round(width*scale);scene.height=Math.round(height*scale);
                ctx.setTransform(scale,0,0,scale,0,0);
                lastScale=scale;
            }
            refresh();
        }
        function draw(now){
            raf=0;
            if (!width || !height || !visible || document.hidden) return;
            const {cities,active,reduced,dark}=live.current;
            if (Math.min(2,window.devicePixelRatio||1)!==lastScale) resize();
            const dt=last ? Math.min(64,now-last) : 16;
            last=now;
            if (focus && !reduced) {
                focus.elapsed+=dt;
                const p=clamp(focus.elapsed/focus.duration,0,1), k=1-(1-p)**3;
                pose.lon=shortest(focus.lon+shortest(goal.lon-focus.lon)*k);
                pose.lat=focus.lat+(goal.lat-focus.lat)*k;
                pose.zoom=focus.zoom+(goal.zoom-focus.zoom)*k-.08*Math.sin(k*Math.PI);
                if(p>=1)focus=null;
            } else {
                if(reduced)focus=null;
                const k=(reduced||drag) ? 1 : 1-Math.exp(-dt/91);
                pose.lon=shortest(pose.lon+shortest(goal.lon-pose.lon)*k);
                pose.lat+=(goal.lat-pose.lat)*k;
                pose.zoom+=(goal.zoom-pose.zoom)*k;
            }
            moving=!!focus||Math.abs(shortest(goal.lon-pose.lon))+Math.abs(goal.lat-pose.lat)+Math.abs(goal.zoom-pose.zoom)*10>.012;
            if(!moving)pose={...goal};
            const lon=pose.lon*deg, lat=pose.lat*deg;
            const r=radius();
            const x=width*.5,y=height*.486;
            // Resize the WebGL buffer once per zoom target. The CSS sphere and its hit
            // projections still follow the easing curve at full frame rate.
            const renderRadius=moving && gl ? r*goal.zoom/pose.zoom : r;
            const side=Math.round(Math.min(gl?1320:(drag||moving?320:710),renderRadius*2*Math.max(1.74,lastScale)));
            const key=[dark,side,lat.toFixed(5),lon.toFixed(5)].join('/');
            const bounds=[x,y,r.toFixed(2),!!gl].join('/');
            if(bounds!==lastBox){
                lastBox=bounds;
                box.classList.toggle('zoomed',pose.zoom>1.05);
                const layer=gl?globe:fallback.current;
                const css='left:'+(x-r)+'px;top:'+(y-r)+'px;width:'+2*r+'px;height:'+2*r+'px';
                layer.style.cssText=css;
                lens.current.style.cssText=css;
            }
            if(key!==oldAngle){
                oldAngle=key;
                renderer.draw(Math.max(8,side),lat,lon,dark);
            }
            const selected=live.current.selectedCountry
            if(countryPoint&&moving&&!drag)showCountry(landAt(countryPoint),countryPoint)
            const feature=live.current.locked||drag?.changed?null:country||selected||live.current.region
            const lifting=plate.render(feature,!!feature&&feature===selected,x,y,r,lon,lat,dark,reduced||!feature,dt)
            describeCountry()
            ctx.clearRect(0,0,width,height);
            // A soft reflection on the ocean tracks the pointer only while interacting.
            if(!reduced&&gl&&pointer){
                const {x:cx,y:cy}=pointer;
                const wash=ctx.createRadialGradient(cx,cy,0,cx,cy,r*.64);
                wash.addColorStop(0,dark?'#c4dde628':'#ffffff61');wash.addColorStop(1,'#ffffff00');
                ctx.save();ctx.fillStyle=wash;
                ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();ctx.restore();
            }
            const si=Math.sin(lat), co=Math.cos(lat);
            points=[];
            for(const city of cities){
                const a=city.lat*deg, b=city.lon*deg-lon, u=Math.cos(a)*Math.cos(b), v=Math.sin(a);
                if (u*co+v*si < .04) continue;
                const px=x+r*Math.cos(a)*Math.sin(b), py=y-r*(v*co-u*si);
                if (px<3||px>width-3||py<3||py>height-3)continue;
                points.push({city,x:px,y:py,z:u*co+v*si});
            }
            const featured=hover||previewKey||chosen;
            let current,hot;
            for(const p of points) {
                if (p.city.key===active?.key) current=p;
                else if (p.city.key!==featured) dot(ctx,p,false,live.current.region===groupForKey(p.city.key),dark);
                if(p.city.key===featured)hot=p;
            }
            const target=drag||moving||(country&&!hover)?null:(hot||current);
            const detail=!!target&&(!!hover||!!previewKey||(!!hot&&hot!==current));
            const labelKey=target?[target.city.key,target.city.name,target.city.count,detail].join('/'):'';
            if (oldLabel!==labelKey){
                oldLabel=labelKey;
                setLabel(target?{...target.city,detail}:null);
            }
            bridge=null;
            if (target && badge.current) {
                const bw=Math.min(188,width*.54,Math.max(101,68+target.city.name.length*13));
                const bh=detail?52:matchMedia('(pointer:coarse)').matches?44:36, gap=15;
                const bx=clamp(target.x-bw/2,6,width-bw-6);
                const by=target.y>bh+gap+5?target.y-bh-gap:Math.min(height-bh-5,target.y+gap);
                if(hover===target.city.key)bridge={x:target.x,y:target.y,left:bx,right:bx+bw,edge:by>target.y?by:by+bh};
                const position=[bw,bh,bx.toFixed(2),by.toFixed(2)].join('/');
                if(position!==oldPosition){
                    oldPosition=position;
                    badge.current.style.cssText='width:'+bw+'px;height:'+bh+'px;transform:translate3d('+bx+'px,'+by+'px,0)';
                }
            }
            if(arrival&&!moving){
                pulseAt=target&&!reduced?now:-Infinity;
                arrival=false;
            }
            const pulse=reduced||drag||moving||hover?1:Math.min(1,(now-pulseAt)/460);
            if(current)dot(ctx,current,true,false,dark,current===target?pulse:1);
            if(hot && hot!==current)dot(ctx,hot,false,true,dark,hot===target?pulse:1);
            if (lifting||moving||(target&&pulse<1)) wake();
            else last=0;
        }
        function localPoint(e) {
            const rect=scene.getBoundingClientRect();
            return {x:(e.clientX-rect.left)*width/rect.width,y:(e.clientY-rect.top)*height/rect.height};
        }
        function hits(e,at=localPoint(e),land=landAt(at)){
            if(leaving||live.current.locked)return [];
            // Keep the city dots directly selectable. An adjacent country must still
            // be pickable, especially in densely populated parts of the map.
            const reach=e.pointerType==='touch'?21:land?7:14;
            const near=[];
            for(const p of points){
                const d=(p.x-at.x)**2+(p.y-at.y)**2;
                if(d<reach*reach)near.push({city:p.city,d});
            }
            return near.sort((a,b)=>a.d-b.d).map(hit=>hit.city);
        }
        function crossingGap(e,at){
            // Only bridge the triangle from this dot to the near edge of its tag.
            if(!bridge||badge.current?.dataset.label!==hover)return false;
            const {x,y,left,right,edge}=bridge, t=(at.y-y)/(edge-y);
            return t>0&&t<=1&&(edge-y)*e.movementY>=0&&
                at.x>=x+(left-x)*t-2&&at.x<=x+(right-x)*t+2;
        }
        function start(e){
            if (leaving||drag||e.button!==0) return;
            scene.dataset.pointer='true';
            scene.focus({preventScroll:true});
            scene.setPointerCapture(e.pointerId);
            const at=localPoint(e),land=landAt(at)
            focus=null;arrival=false;clearHover();
            showCountry(land,at)
            drag={id:e.pointerId,x:e.clientX,y:e.clientY,lon:pose.lon,lat:pose.lat,key:hits(e,at,land)[0]?.key,land,
                changed:false,vx:0,vy:0,ts:e.timeStamp,px:e.clientX,py:e.clientY};
            goal={...pose};refresh();
        }
        function move(e){
            if (drag){
                if (drag.id!==e.pointerId) return;
                const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
                if (!drag.changed && Math.hypot(dx,dy)<4) return;
                if(!drag.changed){clearCountry();chosen=null;beforeSearch=null;live.current.onClear?.();scene.focus({preventScroll:true});}
                drag.changed=true;
                const factor=58/radius();
                const dt=Math.max(5,e.timeStamp-drag.ts);
                const smoothing=1-Math.exp(-dt/34);
                drag.vx+=(clamp((e.clientX-drag.px)*factor/dt,-.68,.68)-drag.vx)*smoothing;
                drag.vy+=(clamp((e.clientY-drag.py)*factor/dt,-.38,.38)-drag.vy)*smoothing;
                drag.ts=e.timeStamp;drag.px=e.clientX;drag.py=e.clientY;
                goal.lon=shortest(drag.lon-dx*factor);goal.lat=clamp(drag.lat+dy*factor,-86,86);
                refresh();
            }else{
                const at=localPoint(e), previous=pointer;
                pointer=gl&&!live.current.reduced&&!live.current.locked&&!leaving&&e.pointerType!=='touch'&&
                    Math.hypot(at.x-width*.5,at.y-height*.486)<radius()?at:null;
                if(pointer||previous)refresh();
                const land=e.pointerType==='touch'?null:landAt(at)
                const key=hits(e,at,land)[0]?.key ?? null;
                if(land!==country||land)refresh()
                showCountry(land,at)
                if(!key&&hover&&crossingGap(e,at)){
                    if(!drop)drop=setTimeout(()=>{drop=0;hover=null;scene.style.cursor='';refresh();},150);
                    return;
                }
                hold();
                scene.style.cursor=key||land?'pointer':'';
                if(key!==hover){hover=key;refresh();}
            }
        }
        function finish(e){
            if(!drag||e.pointerId!==drag.id)return;
            const candidates=e.type==='pointerup'&&!drag.changed && drag.key?hits(e):[];
            const key=drag.key;
            const click=e.type==='pointerup'&&!drag.changed&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<4
            const landed=click&&!key&&drag.land&&drag.land===landAt(localPoint(e))?drag.land:null
            if(drag.changed && e.type==='pointerup' && !live.current.reduced && e.timeStamp-drag.ts<75) {
                goal.lon=shortest(goal.lon-drag.vx*132);
                goal.lat=clamp(goal.lat+drag.vy*132,-86,86);
            }
            drag=null;
            if(scene.hasPointerCapture(e.pointerId))scene.releasePointerCapture(e.pointerId);
            refresh();
            clearCountry()
            if(click&&candidates.length && candidates[0].key===key){
                if(candidates.length===1)live.current.onCity(candidates[0]);
                else live.current.onNearby(candidates.map(c=>c.key));
            }else if(landed){
                beforeSearch=null;chosen=null;live.current.onCountry?.(landed)
            }else if(!key&&click)live.current.onClear?.();
        }
        function leave(e){
            if(e.type==='pointerleave'&&e.currentTarget===scene&&e.relatedTarget instanceof Node&&badge.current?.contains(e.relatedTarget)){
                pointer=null;hold();
            }else clearHover();
            refresh();
        }
        function command(action){
            clearHover();
            focus=null;
            if(action==='home'){
                beforeSearch=null;chosen=null;live.current.onClear?.();
                flyTo(center(live.current.active));
            }
            else if(action==='+'||action==='-')goal.zoom=clamp(goal.zoom*(action==='+'?1.22:1/1.22),.72,3.3);
            else if(action==='ArrowUp'||action==='ArrowDown')goal.lat=clamp(goal.lat+(action==='ArrowUp'?9:-9),-86,86);
            else goal.lon=shortest(goal.lon+(action==='ArrowLeft'?-10:10));
            refresh();
        }
        // Invert the orthographic projection at the cursor, then solve for the new
        // view center that leaves the same point under it. Near the limb the point
        // may leave the visible hemisphere when zooming out: fall back to center.
        function zoomAt(e,zoom,centerPoint=false){
            const at=localPoint(e), r=radius(), phi=pose.lat*deg;
            const u=(at.x-width*.5)/r, v=(height*.486-at.y)/r;
            const w2=1-u*u-v*v, ratio=centerPoint?0:pose.zoom/zoom;
            const a=u*ratio,b=v*ratio,c2=1-a*a-b*b;
            if(w2<0&&centerPoint)return;
            clearHover();focus=null;
            const next={...pose,zoom};
            if(w2>.002&&c2>.002){
                const w=Math.sqrt(w2), c=Math.sqrt(c2);
                const sinLat=v*Math.cos(phi)+w*Math.sin(phi);
                const longitude=pose.lon*deg+Math.atan2(u,w*Math.cos(phi)-v*Math.sin(phi));
                const angle=Math.asin(clamp(sinLat/Math.hypot(b,c),-1,1));
                const tilt=Math.atan2(b,c);
                const p=[angle-tilt,Math.PI-angle-tilt,-Math.PI-angle-tilt].sort((x,y)=>Math.abs(x-phi)-Math.abs(y-phi))[0];
                const lat=clamp(p/deg,-86,86);
                const lon=shortest((longitude-Math.atan2(a,c*Math.cos(p)-b*Math.sin(p)))/deg);
                if(centerPoint||Math.abs(shortest(lon-pose.lon))<70) Object.assign(next,{lat,lon});
            }
            if(centerPoint)flyTo(next);
            else {goal=next;refresh();}
        }
        function keyboardFocus(){delete scene.dataset.pointer;}
        function key(e){
            keyboardFocus();
            if (e.ctrlKey||e.altKey||e.metaKey)return;
            if(['Home','+','=','-','ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)){
                e.preventDefault();command(e.key==='Home'?'home':e.key==='='?'+':e.key);
            }
        }
        function wheel(e){
            if(e.ctrlKey || !e.deltaY || drag)return;
            if (box.clientHeight<350 && document.documentElement.scrollHeight>window.innerHeight && document.activeElement!==scene)return;
            e.preventDefault();
            const pixels=e.deltaY*(e.deltaMode===1?24:e.deltaMode===2?height:1);
            zoomAt(e,clamp(goal.zoom*Math.exp(-clamp(pixels*.002,-.25,.25)),.72,3.3));
        }
        function twice(e){
            if(!drag&&!leaving&&!hits(e).length)zoomAt(e,Math.min(3.3,pose.zoom*1.66),true);
        }
        const visibility=()=>{
            if(!visible||document.hidden){cancelAnimationFrame(raf);raf=0;last=0;drag=null;clearHover();}
            else {resize();refresh();}
        };
        const observer=new ResizeObserver(resize);
        const intersection=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;visibility();});
        const events=[[scene,'pointermove',move],[scene,'pointerdown',start],[scene,'pointerup',finish],
            [scene,'pointercancel',finish],[scene,'lostpointercapture',finish],[scene,'blur',keyboardFocus],[scene,'keydown',key],[scene,'wheel',wheel],
            [scene,'dblclick',twice],[scene,'pointerleave',leave],[badge.current,'pointerenter',hold],
            [scene,'pointercancel',leave],[badge.current,'pointercancel',leave],[box,'pointerleave',leave],[window,'blur',leave],
            [badge.current,'pointerleave',leave],[badge.current,'focus',hold],[badge.current,'blur',leave],[document,'visibilitychange',visibility],
            [globe,'webglcontextlost',lost],[globe,'webglcontextrestored',restored],[window,'resize',resize]];
        for(const [el,name,fn] of events)el.addEventListener(name,fn,{passive:false});
        camera.current={select:remember};
        controls.current={command,update(){
            if(focused!==live.current.active?.key){focused=live.current.active?.key;command('home');}
            if(live.current.locked)clearHover();
            previewCity(live.current.preview||undefined);
            refresh();
        }};
        observer.observe(scene);intersection.observe(box);
        resize();
        return ()=>{
            if(!leaving)camera.current={active:focused,pose:{...(beforeSearch||pose)},label:chosen};
            alive=false;clearTimeout(drop);controls.current=null;
            observer.disconnect();intersection.disconnect();cancelAnimationFrame(raf);
            for(const [el,name,fn] of events)el.removeEventListener(name,fn);
            renderer.dispose();
        };
    },[]);
    useEffect(()=>{controls.current?.update();},[cities,active,locked,preview,region,selectedCountry,reduced,dark]);
    return <div ref={root} className="ms-earth">
        <div className="ms-earth-shadow"/>
        <canvas ref={face} className="ms-earth-glass" aria-hidden="true"/>
        <canvas ref={fallback} className="ms-earth-glass" aria-hidden="true" hidden/>
        <div ref={lens} className="ms-earth-lens" aria-hidden="true"/>
        <canvas ref={raised} className="ms-earth-plate" aria-hidden="true" data-selected-country={selectedCountry||undefined}/>
        <canvas ref={marks} tabIndex={0} className="ms-earth-marks" aria-label="全球节点。悬停或点击国家轮廓可查看地区，点城市标记查看节点。拖动或使用箭头旋转，滚轮缩放，双击放大，Home 定位当前出口，Ctrl K 搜索城市。"/>
        <button ref={badge} type="button" className="ms-earth-tag" hidden={!label} disabled={locked} data-label={label?.key}
            onClick={()=>{const city=cities.find(c=>c.key===label?.key);if(city)onCity(city);}}>
            {!!label && <><span key={label.key}><b>{label.name}</b> <em>{label.code}</em></span>
                {label.detail && <small>{label.count} 个节点　›</small>}</>}
        </button>
        <div ref={hint} className="ms-country-tip" aria-hidden="true" hidden><b/><span/></div>
        <div className="ms-earth-tools" role="group" aria-label="地球视图">
            {[[Plus,'+','放大'],[Minus,'-','缩小'],[LocateFixed,'home','定位当前出口']].map(([Icon,id,title])=>
                <button type="button" key={id} aria-label={title} title={title}
                    onClick={()=>controls.current?.command(id)}><Icon size={icons.action} strokeWidth={1.8}/></button>)}
        </div>
    </div>;
}
