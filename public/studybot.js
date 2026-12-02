/* StudyBot: a small offline "AI" for Supernova Study Party.
   No network and no Claude. It reads plain-text notes, finds the key terms,
   definitions, lists, constants and formulas, turns them into quiz prompts,
   and grades free-text answers by matching keywords, stems and overlap.
   Works in the browser (window.StudyBot) and in Node (module.exports).

   StudyBot.buildDeck(text, title?) -> {title, qs:[...]}   (same format the game uses)
   StudyBot.judge(question, answer, usedLabels) -> {s, label, kind, why}
*/
(function (root) {
  'use strict';
  const STOP = new Set(('a an the and or of to in on for with by from at as is are was were be been being this that these those it its into than then so such can ' +
    'will would should could may might must do does did not no yes we you they he she i our your their his her them us there here which who whom what when where ' +
    'why how all any each both more most other some only own same too very also just using use used via per vs if else about after before over under between through ' +
    'during while above below up down out off again further once one two three get gets got make makes made need needs able given give gives like well new way ways ' +
    'aq e.g i.e etc unit after mastering will able following example examples recall note notes slide page reminder called').split(' '));
  const URL_RE = /\bhttps?:\/\/\S+|\bwww\.\S+/gi;

  /* ---------- text utilities ---------- */
  const clean = s => String(s || '').replace(URL_RE, ' ').replace(/[ \t]/g, ' ').replace(/\r/g, '');
  const words = s => (String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').match(/[a-z][a-z0-9+\-']*[a-z0-9+]|[a-z]/g) || []);
  function stem(w) {
    w = w.toLowerCase();
    if (w.length <= 4) return w;
    w = w.replace(/(ations?|izations?|isations?)$/, 'at').replace(/(ings?|edly|ed|ies|es|ly|ments?|ness)$/, '').replace(/(ise|ize|ises|izes|ised|ized)$/, 'iz').replace(/s$/, '');
    return w.slice(0, 7);
  }
  const content = s => words(s).filter(w => w.length > 2 && !STOP.has(w));
  const stems = s => [...new Set(content(s).map(stem))];
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const trim = (s, n) => { s = s.replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).replace(/\s\S*$/, '') + '…' : s; };
  const wc = s => s.trim().split(/\s+/).filter(Boolean).length;

  /* ---------- reading the notes ---------- */
  function lines(text) {
    return clean(text).split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(l => l && !/^\d+$/.test(l) && !/^[^a-zA-Z0-9]*$/.test(l));
  }
  const BULLET = /^([•●▪◦‣∙·\-–—*]|\d+[.)]|[a-z][.)])\s+/;
  function sentences(ls) {
    // join wrapped lines back into sentences, but keep bullets and headings separate
    const out = []; let buf = '';
    const flush = () => { if (buf) out.push(buf.trim()); buf = ''; };
    for (const l of ls) {
      if (BULLET.test(l)) { flush(); buf = l.replace(BULLET, ''); continue; }
      if (buf && /[a-z,(\-]$/.test(buf) && /^[a-z(]/.test(l)) { buf += ' ' + l; continue; }
      flush(); buf = l;
    }
    flush();
    const res = [];
    for (const s of out) for (const p of s.split(/(?<=[.!?])\s+(?=[A-Z])/)) if (wc(p) >= 3) res.push(p.trim());
    return res;
  }

  /* ---------- key terms (frequency x specificity) ---------- */
  function terms(sents) {
    const uni = new Map(), multi = new Map(), display = new Map();
    for (const s of sents) {
      const ws = words(s);
      for (let i = 0; i < ws.length; i++) {
        const w = ws[i];
        if (w.length > 3 && !STOP.has(w)) uni.set(w, (uni.get(w) || 0) + 1);
        for (const n of [2, 3]) {
          const g = ws.slice(i, i + n);
          if (g.length < n || STOP.has(g[0]) || STOP.has(g[n - 1]) || g.some(x => x.length < 2)) continue;
          if (n === 3 && STOP.has(g[1]) && g[1] !== 'of') continue;
          if (g.some((x, a) => g.some((y, b) => a !== b && y.startsWith(x)))) continue;
          const k = g.join(' '); multi.set(k, (multi.get(k) || 0) + 1);
          if (!display.has(k)) { const m = s.match(new RegExp(g.map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s\\-]+'), 'i')); if (m) display.set(k, m[0]); }
        }
      }
    }
    const list = [];
    for (const [k, c] of multi) if (c >= 2) list.push({ t: k, c, score: c * 2.2 * k.split(' ').length });
    for (const [k, c] of uni) if (c >= 2 && k.length >= 5) list.push({ t: k, c, score: c * (k.length > 8 ? 1.4 : 1) });
    list.sort((a, b) => b.score - a.score);
    // drop single words that are mostly covered by a stronger phrase
    const kept = [];
    for (const x of list) {
      if (kept.some(k => k.t.includes(x.t) && k.c >= x.c * .7) && !x.t.includes(' ')) continue;
      if (kept.some(k => x.t.includes(k.t) && x.c < k.c * .5)) continue;
      const xs = x.t.split(' ');
      if (xs.length > 1 && kept.some(k => { const ks = k.t.split(' '); return ks.length > 1 && xs.filter(w => ks.includes(w)).length >= Math.min(xs.length, ks.length) - (Math.min(xs.length, ks.length) > 2 ? 1 : 0); })) continue;
      kept.push({ ...x, show: display.get(x.t) || x.t });
      if (kept.length >= 60) break;
    }
    return kept;
  }
  // rarer ideas score higher (harder to recall): 30..95 by how seldom the idea appears in the notes
  function rarityScore(c, maxC) { return Math.round(95 - 65 * Math.min(1, Math.log(1 + c) / Math.log(1 + Math.max(2, maxC)))); }

  function kwFor(phrase) {
    const ws = content(phrase); const out = new Set();
    const full = phrase.toLowerCase().replace(/[^a-z0-9+\- ]/g, ' ').replace(/\s+/g, ' ').trim();
    if (full && full.length <= 40) out.add(full);
    for (const w of ws) if (w.length >= 4) out.add(w.length > 7 ? w.slice(0, Math.max(5, w.length - 3)) : w);
    return [...out].slice(0, 6);
  }

  /* ---------- question generators ---------- */
  const DEF = /^(?:the |a |an )?([A-Za-z][\w\s()\-°/+]{1,48}?)\s+(is|are|means|refers to|is defined as|are defined as|is called|are called|is known as|describes)\s+(.{15,220})$/i;
  function definitions(sents) {
    const out = [];
    for (const s of sents) {
      const m = s.match(DEF); if (!m) continue;
      let subj = m[1].trim(), pred = m[3].trim().replace(/[.;:]$/, '');
      const first = subj.split(/\s+/)[0].toLowerCase();
      if (wc(subj) > 6 || content(subj).length === 0 || STOP.has(first) || /^(since|and|but|so|or|then|thus|hence|therefore|because|where|while|when|if|it|this|that|these|those|there|which|they|we|here|each|all|both)$/.test(first)) continue;
      if (!/^[a-z]/i.test(pred) || content(pred).length < 3) continue;
      const pk = content(pred).filter(w => !content(subj).includes(w));
      if (pk.length < 2) continue;
      const imp = [...new Set(pk)].sort((a, b) => b.length - a.length).slice(0, 4);
      const pts = imp.length === 2 ? [55, 45] : imp.length === 3 ? [40, 35, 25] : [30, 25, 25, 20];
      out.push({ t: 'kw', q: `${/^are/i.test(m[2]) ? 'What are' : 'What is'} “${subj}”? Explain in your own words.`, g: imp.map((w, i) => [pts[i], [w.length > 7 ? w.slice(0, w.length - 2) : w]]), ref: cap(subj) + ' ' + m[2] + ' ' + pred + '.', _src: s });
      out.push({ t: 'kw', q: `Which term from your notes matches this description: “${trim(pred, 140)}”?`, g: [[100, kwFor(subj)]], ref: cap(subj) + '.', _src: s });
    }
    return out;
  }
  function lists(ls, maxC, freq) {
    const out = [];
    for (let i = 0; i < ls.length; i++) {
      const head = ls[i]; if (BULLET.test(head) || wc(head) > 12) continue;
      const items = [];
      for (let j = i + 1; j < ls.length && items.length < 10; j++) {
        if (!BULLET.test(ls[j])) { if (items.length && /^[a-z(]/.test(ls[j])) continue; break; }
        const it = ls[j].replace(BULLET, '').trim(); if (wc(it) <= 16 && content(it).length) items.push(it);
      }
      if (items.length < 3) continue;
      const a = items.map(it => { const kw = kwFor(it.split(/[:–—(,]/)[0]); const c = Math.max(1, ...kw.map(k => freq(k))); return [rarityScore(c, maxC), trim(it, 60), kw]; }).filter(x => x[2].length);
      if (a.length < 3) continue;
      out.push({ t: 'pick', q: `Name one point from “${trim(head.replace(/[:.]$/, ''), 70)}” in your notes.`, a, _src: head });
    }
    return out;
  }
  const NUM = /(?:^|[\s(])([A-Za-z][A-Za-z0-9°_]{0,5})\s*=\s*([-+−]?\d[\d.,]*(?:\s*[x×]\s*10\^?[-−]?\d+)?)\s*([A-Za-z°%][A-Za-z0-9°%\/\s\-]{0,14})?/;
  function constants(sents) {
    const out = []; const seen = new Set();
    for (let i = 0; i < sents.length; i++) {
      const s = sents[i]; const m = s.match(NUM); if (!m) continue;
      let v = m[2].replace('−', '-').replace(/,/g, '');
      const sci = v.match(/^([-+]?[\d.]+)\s*[x×]\s*10\^?([-−]?\d+)$/); v = sci ? +sci[1] * Math.pow(10, +sci[2].replace('−', '-')) : +v;
      if (!isFinite(v) || seen.has(m[1] + v)) continue; seen.add(m[1] + v);
      const unit = (m[3] || '').trim().split(/\s+/).slice(0, 2).join(' ').replace(/[.,;]$/, '');
      const ctx = (wc(s) >= 6 ? s : (sents[i - 1] || '') + ' ' + s);
      const blanked = ctx.replace(m[0].trim(), m[1] + ' = ____' + (unit ? ' ' + unit : ''));
      const named = ctx.match(new RegExp('([A-Z]?[a-z][A-Za-z\\- ]{3,40}?)\\s*\\(\\s*' + m[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\)'));
      const before = ctx.slice(0, ctx.indexOf(m[0].trim())).trim();
      const half = /^E[0°o]?$/i.test(m[1]) && /→|e-|e−/.test(before) ? before.replace(/\s{2,}/g, ' ').replace(/\s(?=H2|[A-Z][a-z]?\(?[a-z]*\)?$)/, before.includes('→') ? ' ' : ' → ').trim() : '';
      if (!half && content(blanked).length < 4) continue;
      const qtext = half ? `What is the standard reduction potential E° for ${trim(half, 80)}?${unit ? ' (in ' + unit + ')' : ''}` : named ? `What is the value of the ${named[1].trim().replace(/^(the|a|an) /i, '')} (${m[1]})?${unit ? ' Give it in ' + unit + '.' : ''}`
        : `In your notes: “${trim(blanked, 180)}”. What number goes in the blank?`;
      out.push({ t: 'num', q: qtext, v, tol: Math.max(Math.abs(v) * .01, .005), unit, ref: trim(ctx, 200), _src: s });
    }
    return out;
  }
  function clozes(sents, T, used) {
    const out = [];
    for (const term of T.filter(t => t.t.includes(' ') || t.t.length >= 7).slice(0, 30)) {
      const re = new RegExp('\\b' + term.t.split(' ').map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s\\-]+') + '\\b', 'i');
      const s = sents.filter(x => re.test(x) && wc(x) >= 7 && wc(x) <= 40 && !used.has(x)).sort((a, b) => Math.abs(wc(a) - 18) - Math.abs(wc(b) - 18))[0];
      if (!s) continue; used.add(s);
      const parts = term.t.split(' ');
      const g = parts.length > 1 ? [[60, [term.t, parts.join('')]], ...parts.filter(p => !STOP.has(p) && p.length > 2).map(p => [Math.round(40 / (parts.length - 0)), [p]])] : [[100, [term.t.length > 7 ? term.t.slice(0, term.t.length - 2) : term.t]]];
      out.push({ t: 'kw', q: `Fill in the blank: “${trim(s.replace(re, '_____'), 220)}”`, g, ref: 'Answer: ' + term.show + '. “' + trim(s, 200) + '”', _src: s });
    }
    return out;
  }

  // "X completes / allows / prevents ... " -> "What does X do?"
  const ROLE = /^((?:the |a |an )?[A-Za-z][\w\s()\-/+]{2,45}?)\s+(completes|allows|enables|prevents|causes|requires|produces|converts|transforms|conducts|controls|determines|measures|provides|stores|removes|protects|reduces|increases|decreases|lets|helps)\s+(.{12,220})$/i;
  function roles(sents, used) {
    const out = [];
    for (const s of sents) {
      if (used.has(s)) continue;
      const m = s.match(ROLE); if (!m) continue;
      const subj = m[1].trim(), first = subj.replace(/^(the|a|an) /i, '').split(/\s+/)[0].toLowerCase();
      if (wc(subj) > 7 || STOP.has(first) || /^(since|and|but|so|or|then|this|that|it|which|we|they)$/.test(first)) continue;
      const pred = m[2] + ' ' + m[3].replace(/[.;:]$/, '');
      const key = [...new Set(content(pred).filter(w => !content(subj).includes(w)))].sort((a, b) => b.length - a.length).slice(0, 4);
      if (key.length < 2) continue;
      const pts = key.length === 2 ? [55, 45] : key.length === 3 ? [40, 35, 25] : [30, 25, 25, 20];
      const plural = /s$/i.test(subj.split(/\s+/).pop()) && !/ss$/i.test(subj);
      used.add(s);
      out.push({ t: 'kw', q: `What ${plural ? 'do' : 'does'} ${/^[A-Z]{2}/.test(subj) ? subj : subj.charAt(0).toLowerCase() + subj.slice(1)} do, and how?`, g: key.map((w, i) => [pts[i], [w.length > 7 ? w.slice(0, w.length - 2) : w]]), ref: cap(subj) + ' ' + pred + '.' });
    }
    return out;
  }
  // "If X, Y" / "X > 0, Y" -> "What happens if X?"
  function conditions(sents, used) {
    const out = [];
    for (const s of sents) {
      if (used.has(s)) continue;
      let m = s.match(/^(?:if|when|whenever)\s+(.{3,70}?),\s*(?:then\s+)?(.{12,220})$/i);
      if (!m) m = s.match(/^([^,]{2,30}[<>≤≥]=?\s*[-−]?\d[^,]{0,10}),\s*(.{12,220})$/);
      if (!m) continue;
      const cond = m[1].trim(), res = m[2].trim().replace(/[.;:]$/, '');
      const key = [...new Set(content(res))].sort((a, b) => b.length - a.length).slice(0, 3);
      if (key.length < 2) continue;
      used.add(s);
      out.push({ t: 'kw', q: `According to your notes, what happens when ${cond}?`, g: key.map((w, i) => [[45, 30, 25][i] || 25, [w.length > 7 ? w.slice(0, w.length - 2) : w]]), ref: 'When ' + cond + ': ' + res + '.' });
    }
    return out;
  }
  // headings like "Galvanic Cells and Electrolytic Cells" -> compare question
  function compares(ls, sents, T) {
    const out = [], isTerm = x => T.some(t => x.toLowerCase().includes(t.t));
    for (let i = 0; i < ls.length; i++) {
      if (BULLET.test(ls[i]) || wc(ls[i]) > 10 || /[.!?]$/.test(ls[i])) continue;
      const l = ls[i].replace(/^.*?:\s*/, '');
      const m = l.match(/^([A-Z][\w’'\-]*(?: [A-Z][\w’'\-]*){0,3})\s+(?:and|vs\.?|versus)\s+([A-Z][\w’'\-]*(?: [A-Z][\w’'\-]*){0,3})$/); if (!m) continue;
      const A = m[1].trim(), B = m[2].trim(); if (!isTerm(A) && !isTerm(B)) continue;
      const near = ls.slice(i + 1, i + 9).join(' ');
      const key = [...new Set(content(near))].filter(w => !content(A + ' ' + B).includes(w)).sort((a, b) => b.length - a.length).slice(0, 4);
      if (key.length < 2) continue;
      out.push({ both: isTerm(A) && isTerm(B), t: 'kw', q: `How are ${A.toLowerCase()} and ${B.toLowerCase()} different, or how are they connected?`, g: key.map((w, i) => [[35, 25, 20, 20][i], [w.length > 7 ? w.slice(0, w.length - 2) : w]]).concat([[30, ['spontaneous', 'driven', 'external', 'opposite', 'whereas', 'instead']]]), ref: trim(near, 220) });
    }
    const seen = new Set();
    return out.sort((a, b) => b.both - a.both).filter(q => !seen.has(q.q) && seen.add(q.q)).slice(0, 3).map(({ both, ...q }) => q);
  }

  function buildDeck(text, title) {
    const ls = lines(text); const sents = sentences(ls);
    const T = terms(sents); const all = sents.join(' ').toLowerCase();
    const freq = k => { k = k.toLowerCase(); let n = 0, i = -1; while ((i = all.indexOf(k, i + 1)) !== -1) n++; return n; };
    const maxC = T.length ? Math.max(...T.map(t => t.c)) : 3;
    const used = new Set();
    const defs = definitions(sents); defs.forEach(d => used.add(d._src));
    const qs = [...defs, ...lists(ls, maxC, freq), ...constants(sents)];
    qs.forEach(q => used.add(q._src));
    qs.push(...roles(sents, used), ...conditions(sents, used), ...compares(ls, sents, T));
    // fill-in-the-blank only tops up a thin deck, and never more than 5 (or 15%)
    const room = Math.min(5, Math.max(2, Math.round(qs.length * .15)), Math.max(0, 40 - qs.length));
    qs.push(...clozes(sents, T, used).slice(0, Math.max(2, room)).map(q => ({ ...q, q: q.q.replace('Fill in the blank: ', 'Which term completes this? ') })));
    // one big Krillion-style round: key ideas, rarer = deeper cut
    if (T.length >= 6) {
      const pickT = T.filter(t => /^[a-z]{3}/.test(t.t)).slice(0, 22);
      qs.push({ t: 'pick', q: 'Name a key idea or term that comes up in these notes.', a: pickT.map(t => [rarityScore(t.c, maxC), cap(t.show), [t.t, t.t.replace(/ /g, '')]]) });
    }
    // de-duplicate near-identical prompts, cap the size, interleave types
    const seenQ = new Set(), final = [];
    for (const q of qs) { const k = stems(q.q).slice(0, 8).join(' '); if (seenQ.has(k)) continue; seenQ.add(k); delete q._src; final.push(q); }
    const by = { pick: [], num: [], kw: [] }; final.forEach(q => by[q.t].push(q));
    const mixed = []; while (mixed.length < 45 && (by.pick.length || by.num.length || by.kw.length)) for (const t of ['kw', 'pick', 'kw', 'num']) if (by[t].length && mixed.length < 45) mixed.push(by[t].shift());
    const firstLine = ls.find(l => wc(l) >= 1 && wc(l) <= 8 && /[a-z]/i.test(l)) || 'My notes';
    return { title: trim(title || firstLine, 60), qs: mixed };
  }

  /* ---------- offline judge ---------- */
  function overlap(ans, ref) {
    const A = new Set(stems(ans)), R = stems(ref).slice(0, 10);
    if (!R.length || !A.size) return 0;
    const near = r => [...A].some(a => a === r || (a.length >= 5 && r.length >= 5 && (a.startsWith(r.slice(0, 5)) || r.startsWith(a.slice(0, 5)))));
    const hit = R.filter(near).length; const recall = hit / R.length; const prec = hit / A.size;
    return Math.min(1, recall * 1.5) * (prec < .15 ? .6 : 1);
  }
  function judge(q, answer, used) {
    used = used || [];
    if (!q || !answer || q.t === 'num') return { s: 0, kind: 'miss' };
    if (q.t === 'pick') {
      let best = null;
      for (const [s, l, kw] of q.a) { const o = Math.max(overlap(answer, l), overlap(answer, kw.join(' '))); if (o >= .5 && (!best || o * s > best.o * best.s)) best = { s, l, o }; }
      if (!best) return { s: 0, kind: 'miss' };
      if (used.includes(best.l)) return { s: 0, kind: 'repeat', msg: '“' + best.l + '” is already in orbit. Name a different one.' };
      return { s: Math.round(best.s * Math.min(1, best.o + .2)), label: best.l, kind: 'hit', why: 'StudyBot matched this to “' + best.l + '”.' };
    }
    const o = overlap(answer, q.ref || '');
    const s = Math.round(100 * o);
    return s >= 15 ? { s, label: String(answer).toLowerCase().trim(), kind: 'hit', why: 'StudyBot: your answer covers about ' + Math.round(o * 100) + '% of the key ideas in the model answer.' } : { s: 0, kind: 'miss' };
  }

  const api = { buildDeck, judge, _internals: { lines, sentences, terms, stems } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.StudyBot = api;
})(typeof window !== 'undefined' ? window : globalThis);
