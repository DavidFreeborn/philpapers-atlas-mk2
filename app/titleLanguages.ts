type Counts = Record<string, number>;
type Evidence = {known:number; total:number; counts:Counts; dominant:boolean};
type ByGroup = Record<string, Record<number, Evidence>>;
export type LanguageAudit = {known:number; corpus:Counts; clusters:ByGroup; features:ByGroup};
export type LanguageNote = {suffix:string; description:string};

const languages = new Intl.DisplayNames(['en-GB'], {type:'language'});
const list = new Intl.ListFormat('en-GB', {type:'conjunction'});
const percent = new Intl.NumberFormat('en-GB', {style:'percent', maximumFractionDigits:1});
const number = (n:number) => n.toLocaleString('en-GB');

export function languageNote(evidence:Evidence, audit:LanguageAudit):LanguageNote {
  const counts = Object.entries(evidence.counts);
  const name = (code:string) => languages.of(code) ?? code;
  const names = list.format(counts.map(([code]) => name(code)));
  const rates = counts.map(([code,n]) =>
    name(code)+' accounts for '+number(n)+' ('+percent.format(n/evidence.known)+
    '), compared with '+percent.format(audit.corpus[code]/audit.known)+' across the atlas.');
  return {
    suffix:' ('+(evidence.dominant ? names : 'many '+names+' titles')+')',
    description:'Both detectors identified the title language for '+number(evidence.known)+
      ' of '+number(evidence.total)+' records. Among classified titles, '+rates.join(' '),
  };
}

