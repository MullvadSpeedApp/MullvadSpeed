// Natural Earth Admin 0 1:50m, public domain. See pack-countries.py for the exact input.
import atlasUrl from './Countries.bin'

// Group land and markers for the view. Relay keys always retain their native prefix.
export const countryGroup=code=>['hk','mo','tw'].includes(code)?'cn':code
export const groupForKey=key=>countryGroup(key?.split('-')[0])

const rad=Math.PI/180, tile=5
let atlas
function unpack(){
  const raw=atob(atlasUrl.slice(atlasUrl.indexOf(',')+1))
  if(raw.slice(0,4)!=='NE50')throw Error('Invalid countries layer')
  let offset=4
  const word=()=>raw.charCodeAt(offset++)+256*raw.charCodeAt(offset++)
  const regions=new Map(), cells=new Map()
  while(offset<raw.length){
    const code=countryGroup(raw.slice(offset,offset+2));offset+=2
    const parts=word(), rings=regions.get(code)||[]
    for(let n=0;n<parts;n++){
      const count=word(), xy=new Float32Array(2*count)
      let left=180,right=-180,bottom=90,top=-90
      for(let j=0;j<xy.length;j+=2){
        const lon=xy[j]=word()*360/65535-180, lat=xy[j+1]=word()*180/65535-90
        left=Math.min(left,lon);right=Math.max(right,lon)
        bottom=Math.min(bottom,lat);top=Math.max(top,lat)
      }
      const ring={code,xy,left,right,bottom,top}
      rings.push(ring)
      for(let x=Math.floor(left/tile);x<=Math.floor(right/tile);x++){
        for(let y=Math.floor(bottom/tile);y<=Math.floor(top/tile);y++){
          const key=x*100+y
          if(!cells.has(key))cells.set(key,[])
          cells.get(key).push(ring)
        }
      }
    }
    regions.set(code,rings)
  }
  return {regions,cells}
}

// Hit testing uses geographic rings, independent of zoom, screen pixels, and the
// animated raised face. Even-odd parity preserves lakes and enclaves.
export function countryAt(lon,lat){
  atlas??=unpack()
  const parts=atlas.cells.get(Math.floor(lon/tile)*100+Math.floor(lat/tile))
  if(!parts)return null
  const hits=new Set()
  for(const {code,xy,left,right,bottom,top} of parts){
    if(lon<left||lon>right||lat<bottom||lat>top)continue
    let inside=false
    for(let i=0,j=xy.length-2;i<xy.length;j=i,i+=2){
      const y0=xy[j+1],y1=xy[i+1]
      if((y0>lat)!==(y1>lat)&&lon<(xy[i]-xy[j])*(lat-y0)/(y1-y0)+xy[j])inside=!inside
    }
    if(inside){if(hits.has(code))hits.delete(code);else hits.add(code)}
  }
  return hits.values().next().value||null
}

export function hitCountry(at,x,y,r,pose){
  const u=(at.x-x)/r,v=(y-at.y)/r,z2=1-u*u-v*v
  if(z2<=0)return null
  const z=Math.sqrt(z2),c=Math.cos(pose.lat*rad),s=Math.sin(pose.lat*rad)
  const lat=Math.asin(Math.min(1,Math.max(-1,v*c+z*s)))/rad
  const lon=(pose.lon+Math.atan2(u,z*c-v*s)/rad+540)%360-180
  return countryAt(lon,lat)
}

// Rotate each vertex into the same orthographic frame as the WebGL sphere.
// A coast crossing the horizon closes along the visible limb, never a chord.
function silhouette(code,lon,lat){
  atlas??=unpack()
  const rings=atlas.regions.get(code)
  if(!rings)return null
  const path=new Path2D(),sn=Math.sin(lat),cs=Math.cos(lat)
  let minX=1,minY=1,maxX=-1,maxY=-1
  for(const ring of rings){
    const p=ring.xy
    if(!ring.xyz){
      ring.xyz=new Float32Array(p.length/2*3)
      for(let i=0,k=0;i<p.length;i+=2){
        const a=p[i]*rad,b=p[i+1]*rad,f=Math.cos(b)
        ring.xyz[k++]=Math.sin(a)*f;ring.xyz[k++]=Math.cos(a)*f;ring.xyz[k++]=Math.sin(b)
      }
    }
    const xyz=ring.xyz,sl=Math.sin(lon),cl=Math.cos(lon)
    let first=-1,px,py,pz,exit
    for(let i=0,end=xyz.length;i<end;i+=3){
      const j=i%xyz.length
      const x=xyz[j]*cl-xyz[j+1]*sl,t=xyz[j+1]*cl+xyz[j]*sl
      const y=t*sn-xyz[j+2]*cs,z=t*cs+xyz[j+2]*sn
      if(first<0){
        if(z<0)continue
        first=i;end=first+xyz.length+3
        path.moveTo(x,y)
      }else{
        if((z<0)!==(pz<0)){
          const f=pz/(pz-z)
          const angle=Math.atan2(py+(y-py)*f,px+(x-px)*f)
          if(z<0){path.lineTo(Math.cos(angle),Math.sin(angle));exit=angle}
          else path.arc(0,0,1,exit,angle,Math.sin(angle-exit)<0)
        }
        if(z>=0)path.lineTo(x,y)
      }
      if(z>=0){minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y)}
      px=x;py=y;pz=z
    }
    if(first>=0)path.closePath()
  }
  if(minX>maxX)return null
  return {path,minX,minY,maxX,maxY}
}

export function countryLayer(canvas){
  const g=canvas.getContext('2d')
  let code,amount=0,shape,key='',last='',scale=1
  function resize(w,h,dpr){
    scale=dpr;last=''
    canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr)
  }
  function render(target,selected,x,y,r,lon,lat,dark,reduced,dt){
    if(target&&target!==code){code=target;amount=0}
    const goal=target?(selected?1:.88):0
    amount=reduced?goal:amount+(goal-amount)*(1-Math.exp(-Math.min(dt,32)/(target?50:22)))
    if(Math.abs(goal-amount)<.014)amount=goal
    if(!amount&&!target)code=null
    const projection=code?[code,lon.toFixed(5),lat.toFixed(5)].join('/'):''
    if(projection!==key){shape=code?silhouette(code,lon,lat):null;key=projection}
    const frame=shape?[key,x,y,r.toFixed(2),amount.toFixed(3),dark,selected].join('/'):'off'
    if(frame===last)return amount!==goal
    last=frame
    g.resetTransform()
    g.clearRect(0,0,canvas.width,canvas.height)
    canvas.dataset.lift=String(Math.round(100*amount))
    if(!shape)return amount!==goal
    const {path,minX,minY,maxX,maxY}=shape
    const size=r*Math.max(maxX-minX,maxY-minY)
    const rise=Math.min(15,Math.max(3.4,Math.min(r*.058,size*.135)))*amount
    const bias=rise*.52
    g.setTransform(scale,0,0,scale,scale*x,scale*y)
    g.globalAlpha=Math.min(1,amount*2.4)
    g.lineJoin='round'
    function surface(h){
      const radius=r+rise*h
      g.setTransform(scale*radius,0,0,scale*radius,scale*x,scale*(y-bias*h))
    }
    surface(0)
    g.shadowBlur=(4+rise*.8)*scale;g.shadowOffsetY=rise*.55*scale
    g.shadowColor=dark?'#000e':'#193938a8'
    g.fillStyle=dark?'#090b0c':'#496762'
    g.fill(path,'evenodd')
    g.shadowBlur=g.shadowOffsetY=0;g.shadowColor='transparent'
    // Reproject the cross-sections at increasing altitude for a continuous bevel.
    const slices=Math.max(2,Math.ceil(rise*1.6))
    for(let i=1;i<=slices;i++){
      surface(i/slices)
      g.strokeStyle=dark?'rgb('+[68+i,59+i,42+i].join(',')+')':'rgb('+[74+i,110+i,106+i].join(',')+')'
      g.lineWidth=1.45/r
      g.stroke(path)
    }
    const face=g.createLinearGradient(minX,minY,maxX,maxY)
    const stops=dark?['#c9ae7c','#947a52','#67543c','#493d31']:['#f6fffc','#d1ece5','#91c5b9','#5b968b']
    ;[0,.29,.69,1].forEach((at,i)=>face.addColorStop(at,stops[i]))
    g.fillStyle=face;g.fill(path,'evenodd')
    g.strokeStyle=dark?'#ffe1ab':'#f1fffa'
    g.lineWidth=(selected?1.45:1.05)/(r+rise);g.stroke(path)
    // Rim glint is clipped to the upper surface, including all cutouts.
    g.save()
    g.clip(path,'evenodd')
    const gleam=g.createLinearGradient(0,minY,0,maxY)
    gleam.addColorStop(0,'#ffffff50');gleam.addColorStop(.5,'#ffffff00');gleam.addColorStop(1,'#10272324')
    g.fillStyle=gleam;g.fillRect(-1,-1,2,2)
    g.restore()
    return amount!==goal
  }
  return {render,resize}
}
