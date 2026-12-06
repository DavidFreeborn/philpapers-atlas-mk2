import {featureName} from './features';
import type {Feature} from './data';

export default function FeatureRow({item,selected,onClick}:{item:Feature;selected:boolean;onClick:()=>void}){
  const name=featureName(item);
  const summary=item.chunk<0?'Source label':item.mapped?item.mapped+' mappable':'Examples only';
  return <button className={'group-entry '+(selected?'active':'')} aria-pressed={item.mapped?selected:undefined}
    title={name+' · #'+item.id+' · '+summary} onClick={onClick}>
    <i className="cluster-swatch"/><span>{name}<small>#{item.id} · {summary}</small></span>
    <b aria-hidden="true">{selected?'✓':item.mapped?'+':'›'}</b></button>
}
