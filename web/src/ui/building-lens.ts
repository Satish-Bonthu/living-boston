import {U} from '../engine/env.ts';
import {BUILDING_USE} from '../engine/building-use.ts';
import type {Engine} from '../engine/engine.ts';
import type {App} from './app.ts';
import {h} from './dom.ts';

/** Selectable source-tagged lens, independent of the seasonal preview. */
export class BuildingLens {
  enabled=false;filter=-1;source=false;
  private legend=h('section',{class:'city-legend',hidden:true,'aria-label':'Building use legend'});
  constructor(private en:Engine,private app:App){
    app.buildingPanel=el=>this.render(el);app.root.append(this.legend);
  }
  set(on:boolean,filter=-1){this.source=false;this.enabled=on&&!!this.en.city.meta.buildingUse;this.filter=filter;U.uBuildingMode.value=this.enabled?1:0;U.uBuildingFilter.value=filter;this.drawLegend();}
  private drawLegend(){
    this.legend.hidden=!this.enabled&&!this.source;
    if(this.source){this.legend.replaceChildren(h('div',{class:'legend-head'},h('strong',{},'Footprint provenance'),h('button',{onclick:()=>{this.set(false);},'aria-label':'Hide footprint source palette'},'×')),h('div',{class:'legend-items'},h('span',{},h('i',{style:'background:#16967b'}),'Municipal match'),h('span',{},h('i',{style:'background:#90989c'}),'Legacy / distant LOD')),h('small',{},'Matched footprints only; heights remain modelled.'));return;}
    const items=this.filter>=0?[this.filter]:BUILDING_USE.map((_,i)=>i);
    this.legend.replaceChildren(h('div',{class:'legend-head'},h('strong',{},'Mapped building use'),h('button',{onclick:()=>{this.set(false);},'aria-label':'Hide building palette'},'×')),h('div',{class:'legend-items'},...items.map(i=>h('span',{},h('i',{style:'background:'+BUILDING_USE[i].color}),BUILDING_USE[i].name))),h('small',{},this.filter>=0?'Other buildings are dimmed.':'Unknown footprints are not assigned a use.'));
  }
  private render(el:HTMLElement){
    const active=this.enabled,available=!!this.en.city.meta.buildingUse,m=this.en.city.meta.municipal;
    const refresh=()=>this.render(el);
    const choice=(n:string,on:boolean,fn:()=>void)=>h('button',{class:on?'on':'',onclick:()=>{fn();refresh();}},n);
    el.replaceChildren(...[h('div',{class:'dh'},h('h2',{},'City appearance')),
      h('div',{class:'chips'},choice('Daylight model',this.en.appearance==='model',()=>this.en.setAppearance('model')),choice('Live atmosphere',this.en.appearance==='live',()=>this.en.setAppearance('live'))),
      h('p',{class:'quiet'},'Daylight model uses fixed illustrative lighting and simplified materials; live atmosphere follows actual time and weather. Physics uses a neutral study view.'),
      h('div',{class:'dh'},h('h2',{},'Geometry source')),
      m?h('div',{class:'municipal-summary'},h('b',{},m.matched.toLocaleString()+' municipal footprints'),h('p',{class:'quiet'},m.tiles+' updated near tiles · '+(m.withFloors?m.withFloors.toLocaleString()+' recorded floor counts':'No populated public floor counts')),h('div',{class:'chips'},choice('Footprint provenance',this.source,()=>{this.set(false);this.source=true;U.uBuildingMode.value=2;this.drawLegend();}),choice('Return to city',!this.source,()=>this.set(false))),h('p',{class:'quiet'},'Reykjavík municipal open data (LUKR). Green denotes a high-confidence matched polygon; grey denotes the original model or distant LOD. Heights and roof profiles remain modelled.'),h('a',{href:'https://reykjavik.is/en/geospatial-information',target:'_blank',rel:'noopener noreferrer'},'Municipal source')):h('p',{class:'quiet'},'Install the Phase 7 municipal-enhanced city archive to inspect source footprints. The Phase 3 archive still works.'),
      h('div',{class:'dh'},h('h2',{},'Building use')),
      h('p',{class:'quiet'},'Explore Reykjavík by mapped building type rather than facade material. Colours are classifications, not occupancy data.'),
      h('div',{class:'chips'},choice('Natural city',!active&&!this.source,()=>this.set(false)),choice('Tagged palette',active,()=>{if(available)this.set(true);else this.app.say('Install the Phase 3 city archive for mapped building tags.');})),
      !available?h('p',{class:'quiet'},'This archive predates building-use tags. Install the Phase 3 tiles.'):null,
      h('div',{class:'dh'},h('h2',{},'Highlight')),
      h('div',{class:'use-choices'},h('button',{class:this.filter===-1&&active?'on':'',disabled:!available,onclick:()=>{this.set(true);refresh();}},'All categories'),
        ...BUILDING_USE.map((c,i)=>h('button',{disabled:!available,class:active&&this.filter===i?'on':'',onclick:()=>{this.set(true,i);refresh();}},h('i',{style:'background:'+c.color}),c.name))),
      h('p',{class:'quiet'},'Classification uses OpenStreetMap or Overture class/subtype tags. Grey means the source does not specify a use. Click a building to inspect its tag category.'),
      h('div',{class:'dh'},h('h2',{},'Camera & clarity')),
      h('div',{class:'chips'},choice('Sharp city',this.en.city.detail,()=>this.clarity(true)),choice('Miniature',!this.en.city.detail,()=>this.clarity(false))),
      h('p',{class:'quiet'},'Sharp city: wider lens, extended high-detail range, no miniature blur. Use Settings → High for more pixels and antialiasing when your GPU allows.')].filter(Boolean) as Node[]);
  }
  private clarity(on:boolean){this.en.city.detail=on;this.en.post.dof=on?0:1;try{localStorage.setItem('lb.sharp',JSON.stringify(on));localStorage.setItem('lb.dof',JSON.stringify(!on));}catch{}this.en.sDirty=true;this.en.resize();}
}
