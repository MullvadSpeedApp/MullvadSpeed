// The score uses whole percentage points. Keep the original ratio throughout
// a drag (and keyboard repeats), even if an intermediate result rounds to zero.
export const defaultWeights = [75, 20, 5, 0]

export function weightBounds(values, index) {
  // A score must include download or, in builds that offer it, Ping.
  const min = (index===0 && !values[3]) || (index===3 && !values[0]) ? 1 : 0
  return [min, index===0 || index===3 ? 100 : 99]
}

export function allocateWeights(start, index, requested) {
  const [min,max] = weightBounds(start,index)
  const value = Math.max(min,Math.min(max,Math.round(requested)))
  const left = 100 - value
  const others = start.map((_,i)=>i).filter(i=>i!==index)
  const ratio = others.some(i=>start[i]>0) ? start : defaultWeights
  const sum = others.reduce((n,i)=>n+ratio[i],0)
  const out = start.map((_,i)=>i===index ? value : Math.floor(left*ratio[i]/sum))

  // Largest remainders receive spare points. Equal fractions use display order.
  const extra = 100 - out.reduce((a,b)=>a+b,0)
  others.sort((a,b)=>(left*ratio[b])%sum - (left*ratio[a])%sum || a-b)
  for (let i=0;i<extra;i++) out[others[i]]++

  // At the limit, rounding must not drop both scoring signals.
  if (!out[0] && !out[3]) {
    const keep = index===0 || (index!==3 && start[3]>start[0]) ? 3 : 0
    const donor = others.find(i=>out[i]>0)
    out[donor]--
    out[keep]++
  }
  return out
}
