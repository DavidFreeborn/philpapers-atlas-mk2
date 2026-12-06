import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {gunzipSync, gzipSync, inflateSync} from 'node:zlib';
import {termsFor} from '../app/rankTerms.ts';

const [database, data, output, paperFile] = process.argv.slice(2);
const read = filename => JSON.parse(fs.readFileSync(path.join(data, filename), 'utf8'));
const sets = read('features.json');
const reference = read('title-terms.json');
const papers = JSON.parse(gunzipSync(fs.readFileSync(path.join(output, paperFile))));
const db = new DatabaseSync(database, {readOnly: true});
const get = db.prepare('SELECT record FROM features WHERE ds = ? AND id = ?');

function write(label, value) {
  const bytes = gzipSync(JSON.stringify(value), {level: 6});
  const digest = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  const filename = label + '-' + digest + '.json.gz';
  fs.writeFileSync(path.join(output, filename), bytes);
  return filename;
}

function indexFeature(dataset, item) {
  const entry = get.get(dataset, item.id);
  if (!entry) throw Error('Missing feature ' + dataset + '/' + item.id);
  const record = JSON.parse(inflateSync(entry.record));
  if (record.dataset !== dataset || record.id !== item.id || record.top.length !== record.emb_rows.length) {
    throw Error('Misaligned feature record ' + dataset + '/' + item.id);
  }
  const titles = new Set();
  const mapped = new Set();
  let bestScore = -Infinity;
  let bestTitle;
  item.available = 0;
  record.top.forEach((example, i) => {
    const row = record.emb_rows[i];
    let title = example.t?.trim();
    if (row !== -1) {
      if (!Number.isInteger(row) || !papers[row] || papers[row][0] !== example.id) {
        throw Error('Feature example ' + example.id + ' disagrees with atlas row ' + row);
      }
      title = papers[row][1];
      if (Number.isFinite(example.act)) mapped.add(row);
    }
    if (Number.isFinite(example.act)) item.available++;
    if (!title || /^[(\[]no title[)\]]$/i.test(title)) return;
    titles.add(title);
    if (example.act > bestScore) {
      bestTitle = title;
      bestScore = example.act;
    }
  });
  item.terms = termsFor([...titles], reference, true);
  if (!item.terms.length && bestTitle) item.exampleTitle = bestTitle;
  item.mapped = mapped.size;
  return record;
}

let featureCount = 0;
for (const set of sets) {
  set.chunks = [];
  for (let start = 0; start < set.latents.length; start += 64) {
    const records = {};
    for (const item of set.latents.slice(start, start + 64)) {
      item.chunk = set.chunks.length;
      records[item.id] = indexFeature(set.name, item);
      featureCount++;
    }
    set.chunks.push(write(set.name + '-' + set.chunks.length, records));
  }
}
db.close();
console.log(JSON.stringify({catalog: write('catalog', sets), featureCount}));
