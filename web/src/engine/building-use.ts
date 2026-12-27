/** Tag-based palette shared by the shader, filter chips and the building inspector. */
export const BUILDING_USE = [
  {name:'Unknown / untagged',color:'#718294'},
  {name:'Residential',color:'#75b9f3'},
  {name:'Commerce & offices',color:'#f7bc4a'},
  {name:'Education & research',color:'#ab90f1'},
  {name:'Healthcare',color:'#ef6a83'},
  {name:'Churches & worship',color:'#e7a8d9'},
  {name:'Civic, culture & leisure',color:'#43d6ad'},
  {name:'Industry & agriculture',color:'#eb8755'},
  {name:'Transport & utilities',color:'#a1b95d'},
] as const;
export const buildingUse=(id:number|undefined)=>BUILDING_USE[id??0]??BUILDING_USE[0];
/** Far LOD is suppressed according to the tile that owns the entire building. */
export function ownerMasked(owner:number, mask:number){return owner>=1&&owner<=16&&((mask>>(owner-1))&1)===1;}
