export type Reference={documents:number;stop:string[];df:Record<string,number>};
const featureStops='theory theories philosophy philosophical teoría teorías teoria teorias théorie théories theorie theorien filosofía filosofías filosofia filosofie philosophie philosophique filosófica filosófico como cómo sobre que qué las los una para por con del sus entre más este esta uno nos des les une est dans sur pour aux par avec die das den dem der und zur zum ein eine einer von für über che della delle degli per nel nella gli sul uma dos das não com pela pelo het van een met zijn että sekä tai kuin joka myös ole sen mitä'.split(' ');
export function termsFor(titles:string[],reference:Reference,feature=false){
  const stops=new Set(feature?[...reference.stop,...featureStops]:reference.stop),frequency=new Map<string,number>();
  for(const title of titles){
    const words=title.normalize('NFC').toLowerCase().match(/\p{L}+(?:['’]\p{L}+)?/gu)??[];
    const terms=new Set<string>();let previous='';
    for(const word of words){
      if(word.length<3||stops.has(word)){previous='';continue}
      terms.add(word);if(previous)terms.add(previous+' '+word);previous=word;
    }
    for(const term of terms)frequency.set(term,(frequency.get(term)??0)+1);
  }
  const score=(term:string,count:number)=>count/titles.length*(1+Math.log((1+reference.documents)/(1+(reference.df[term]??1))));
  const ranked=[...frequency].filter(([,count])=>titles.length<3||count>=2)
    .sort((a,b)=>score(b[0],b[1])-score(a[0],a[1])||a[0].localeCompare(b[0]));
  const kept:string[]=[];
  for(const [term] of ranked){if(kept.some(k=>(' '+k+' ').includes(' '+term+' ')||(' '+term+' ').includes(' '+k+' ')))continue;
    kept.push(term);if(kept.length===3)break}
  return kept;
}
