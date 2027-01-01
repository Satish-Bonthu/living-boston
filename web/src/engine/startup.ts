/** Load the immutable terrain inputs concurrently after the manifest.
 * Shore tint is optional; both height fields must succeed before geometry is shown.
 */
export async function loadTerrainBuffers(version:string, hasPilot:boolean, fetcher:typeof fetch=fetch) {
  async function load(name:string, priority:'high'|'low') {
    const res=await fetcher('/city/'+name+'.bin?v='+encodeURIComponent(version),{priority});
    if(!res.ok)throw new Error('City '+name+' unavailable (HTTP '+res.status+')');
    return res.arrayBuffer();
  }
  const [height,pilot,shore]=await Promise.all([
    load('height','high'),
    hasPilot?load('pilot-height','high'):Promise.resolve(null),
    load('shore','low').catch(()=>null)
  ]);
  return {height,pilot,shore};
}

export interface StartupTimings {
  manifestMs:number|null;
  terrainTransferMs:number|null;
  terrainPreparationMs:number|null;
  firstRevealMs:number|null;
  firstRevealTiles:number|null;
  firstRevealPending:number|null;
  initialViewSettledMs:number|null;
}
export function newStartupTimings():StartupTimings {
  return {manifestMs:null,terrainTransferMs:null,terrainPreparationMs:null,firstRevealMs:null,firstRevealTiles:null,firstRevealPending:null,initialViewSettledMs:null};
}
