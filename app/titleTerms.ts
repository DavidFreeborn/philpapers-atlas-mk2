import {json} from './data';
import type {Reference} from './rankTerms';
export {termsFor} from './rankTerms';
let reference:Promise<Reference>|undefined;
export function titleReference(){
  return reference??=json<Reference>('data/title-terms.json').catch(e=>{reference=undefined;throw e});
}
