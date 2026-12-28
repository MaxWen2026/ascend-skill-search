/* AscendSkill full-text search engine (client-side, no dependencies). */
(function (global) {
  'use strict';

  const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff]/;
  const TOKEN_RE = /[\u3400-\u4dbf\u4e00-\u9fff]+|[a-z0-9][a-z0-9_./+#-]*/g;
  const FIELD_KEYS = ['title', 'kw', 'desc', 'heads', 'body'];
  const FIELD_SRC = { title: 'title', kw: 'kw', desc: 'desc', heads: 'heads', body: 'text' };
  const FIELD_WEIGHTS = { title: 12, kw: 8, desc: 5, heads: 3, body: 1 };
  const K1 = 1.2;
  const B = 0.4;
  const MIN_COVERAGE = 0.16;
  const TYPE_RANK = { skill: 1, topic: 2, hub: 3, project: 4, plugin: 5, learn: 6, guide: 7, index: 8, page: 9 };

  const STOP_PHRASES = [
    '怎么办', '为什么', '怎么样', '怎么', '如何', '什么', '是什么', '有哪些', '请问', '一下',
    '能否', '可以', '有没有', '哪个', '哪些', '哪里', '是否', '帮我', '帮忙', '想要', '我想',
    '我们', '你们', '他们', '以及', '或者', '还是', '这个', '那个', '这些', '那些', '关于',
    '有关', '应该', '需要', '怎么弄', '一个'
  ];
  const STOP_CHARS = new Set('的了吗呢啊吧呀哦嗯'.split(''));

  // Query-expansion dictionary (lowercase keys). Expansions are weighted lower than the original term.
  const SYNONYMS = {
    'oom': ['显存', '内存', 'out of memory', 'memory'],
    '爆显存': ['oom', '显存不足', '内存不足', 'out of memory'],
    '显存不足': ['oom', '显存', '内存'],
    '显存': ['oom', 'memory', '内存'],
    '量化': ['quantization', 'quant', 'msmodelslim', '量化调优'],
    'quant': ['量化', 'quantization', 'quantize'],
    'quantization': ['量化', 'quant', 'msmodelslim'],
    '精度': ['accuracy', '对齐', '误差', '对齐'],
    'accuracy': ['精度', '对齐', '误差'],
    '性能': ['profiling', '优化', 'perf', '调优'],
    'profiling': ['性能', '采集', '剖析', 'profiler'],
    'profile': ['profiling', '性能', '采集'],
    '慢': ['性能', '优化', '耗时', '加速'],
    '卡': ['卡住', '卡死', 'hang', '无响应'],
    '卡住': ['卡死', 'hang', '无响应', '阻塞'],
    '卡死': ['卡住', 'hang', '无响应'],
    '迁移': ['适配', 'migration', 'adapter', '模型迁移'],
    'migration': ['迁移', '适配'],
    '适配': ['adapter', '迁移', 'adapt'],
    'adapter': ['适配', 'adapt'],
    '部署': ['deploy', '服务', 'serving', '启动'],
    'deploy': ['部署', '服务', 'serving'],
    '推理': ['infer', 'inference', '推理优化'],
    'inference': ['推理', 'infer'],
    '训练': ['train', 'training', 'rl'],
    'training': ['训练', 'train'],
    '算子': ['operator', 'kernel', 'ops'],
    'operator': ['算子', 'kernel', 'ops'],
    '测试': ['验证', 'test', '验证', 'atk'],
    '验收': ['测试', '验证', '门禁', '验收门禁'],
    '报错': ['错误', 'error', '失败', '异常', '报错'],
    '失败': ['报错', '错误', 'error', '异常'],
    '异常': ['报错', '错误', 'error', '异常'],
    'error': ['报错', '错误', '异常', '失败'],
    '环境': ['env', '环境体检', '依赖', '配置'],
    '日志': ['log', '采集', 'dump'],
    '远程': ['ssh', 'ssh-by-http', '远程执行', 'http'],
    '调优': ['优化', 'tuning', '调优'],
    '优化': ['调优', 'tuning', '性能', 'optimize'],
    'tuning': ['调优', '优化'],
    '精度不对': ['精度', '对齐', '误差', '精度异常'],
    '乱码': ['精度', '乱码', '复读', '异常'],
    '复读': ['乱码', '重复', '精度'],
    'atk': ['测试', '验证', '验收', 'atk'],
    'tiling': ['切分', '分块', 'tiling', '设计']
  };

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function escapeRegExp(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function normalizeSpace(s) {
    return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  }

  function cleanCjk(run) {
    let s = run;
    for (const p of STOP_PHRASES) {
      if (s.indexOf(p) !== -1) s = s.split(p).join('');
    }
    let out = '';
    for (const ch of s) if (!STOP_CHARS.has(ch)) out += ch;
    return out || run;
  }

  function tokenize(text) {
    const map = new Map();
    let total = 0;
    if (!text) return { map: map, total: 0 };
    const s = String(text).toLowerCase();
    TOKEN_RE.lastIndex = 0;
    let m;
    while ((m = TOKEN_RE.exec(s))) {
      const raw = m[0];
      if (raw.charCodeAt(0) >= 0x3400) {
        const n = raw.length;
        if (n === 1) {
          map.set(raw, (map.get(raw) || 0) + 1);
          total += 1;
        } else {
          for (let i = 0; i < n - 1; i++) {
            const bg = raw.slice(i, i + 2);
            map.set(bg, (map.get(bg) || 0) + 1);
            total += 1;
          }
        }
      } else {
        const tok = raw.replace(/[._/#-]+$/, '');
        if (!tok) continue;
        map.set(tok, (map.get(tok) || 0) + 1);
        total += 1;
        if (/[._/#-]/.test(tok)) {
          for (const p of tok.split(/[._/#-]+/)) {
            if (p.length >= 2 && p !== tok) {
              map.set(p, (map.get(p) || 0) + 1);
              total += 1;
            }
          }
        }
      }
    }
    return { map: map, total: total };
  }

  function countOccurrences(haystack, needle) {
    if (!haystack || !needle) return 0;
    let count = 0, from = 0;
    while (count < 24) {
      const idx = haystack.indexOf(needle, from);
      if (idx === -1) break;
      count++;
      from = idx + needle.length;
    }
    return count;
  }

  function createEngine(data) {
    const docs = data.docs || [];
    const N = docs.length;
    const avgs = {};
    const dfMap = new Map();
    const asciiVocab = new Set();
    const fuzzySet = new Set();
    const asciiPrefixCache = new Map();
    const subDfCache = new Map();

    for (const key of FIELD_KEYS) avgs[key] = 0;

    for (const doc of docs) {
      const normal = {
        title: String(doc.title || '').toLowerCase(),
        kw: String(doc.kw || '').toLowerCase(),
        desc: String(doc.desc || '').toLowerCase(),
        heads: String(doc.heads || '').toLowerCase(),
        body: String(doc.text || '').toLowerCase()
      };
      const maps = {};
      const lens = {};
      const seen = new Set();
      for (const key of FIELD_KEYS) {
        const tk = tokenize(normal[key]);
        maps[key] = tk.map;
        lens[key] = tk.total;
        avgs[key] += tk.total;
        for (const tok of tk.map.keys()) seen.add(tok);
      }
      for (const tok of seen) {
        dfMap.set(tok, (dfMap.get(tok) || 0) + 1);
        if (/^[a-z]/.test(tok) && tok.length >= 1 && tok.length <= 40) asciiVocab.add(tok);
      }
      for (const key of ['title', 'kw', 'desc', 'heads']) {
        for (const tok of maps[key].keys()) {
          if (/^[a-z]/.test(tok) && tok.length >= 3 && tok.length <= 28) {
            fuzzySet.add(tok);
          }
        }
      }
      doc.__e = {
        lower: normal, maps: maps, lens: lens,
        py: String(doc.py || '').toLowerCase(),
        pyi: String(doc.pyi || '').toLowerCase(),
        pyt: String(doc.pyt || '').toLowerCase(),
        pyti: String(doc.pyti || '').toLowerCase(),
        pyk: String(doc.pyk || '').toLowerCase(),
        pyki: String(doc.pyki || '').toLowerCase()
      };
    }
    for (const key of FIELD_KEYS) avgs[key] = N ? avgs[key] / N : 1;
    const asciiList = Array.from(asciiVocab);
    const fuzzyList = Array.from(fuzzySet);
    const fuzzyMap = new Map();
    for (const tok of fuzzyList) fuzzyMap.set(tok, dfMap.get(tok) || 0);

    function idfOf(df) {
      return Math.log(1 + (N - df + 0.5) / (df + 0.5));
    }
    function dfOf(tok) {
      return dfMap.get(tok) || 0;
    }
    function bm25Tf(cnt, len, avg) {
      if (!cnt) return 0;
      const norm = 1 - B + B * (len / (avg || 1));
      return (cnt * (K1 + 1)) / (cnt + K1 * norm);
    }
    function matchAsciiTokens(prefix) {
      const key = prefix;
      if (asciiPrefixCache.has(key)) return asciiPrefixCache.get(key);
      let out;
      if (!prefix) out = [];
      else if (prefix.length < 2) out = asciiVocab.has(prefix) ? [prefix] : [];
      else {
        out = [];
        for (let i = 0; i < asciiList.length; i++) {
          if (asciiList[i].startsWith(prefix)) out.push(asciiList[i]);
        }
      }
      if (asciiPrefixCache.size < 500) asciiPrefixCache.set(key, out);
      return out;
    }
    function substringDf(term) {
      if (subDfCache.has(term)) return subDfCache.get(term);
      let n = 0;
      for (const doc of docs) {
        const e = doc.__e;
        if (e.lower.title.indexOf(term) !== -1 || e.lower.kw.indexOf(term) !== -1 ||
            e.lower.desc.indexOf(term) !== -1 || e.lower.heads.indexOf(term) !== -1 ||
            e.lower.body.indexOf(term) !== -1) n++;
      }
      subDfCache.set(term, n);
      return n;
    }

    function initialsMatch(partsStr, t) {
      if (!partsStr || !t) return false;
      const parts = partsStr.split(' ');
      for (let i = 0; i < parts.length; i++) {
        if (parts[i].startsWith(t)) return true;
      }
      return false;
    }

    function makeFeature(kind, text, weight, primary) {
      return { kind: kind, text: text, weight: weight, primary: primary, idf: 0, tokens: null };
    }

    function makeAsciiFeature(text, weight, primary) {
      const f = makeFeature('ascii', text, weight, primary);
      const tokens = matchAsciiTokens(text);
      f.tokens = tokens;
      let df = 0;
      for (const t of tokens) df += dfOf(t);
      df = Math.min(N, df);
      if (df > 0) f.idf = idfOf(df);
      else if (tokens.length === 0) f.idf = 0;
      return f;
    }

    function makeCjkFeatures(text, weight, primary) {
      const out = [];
      if (!text) return out;
      if (text.length === 1) {
        const f = makeFeature('sub', text, weight, primary);
        const df = substringDf(text);
        f.idf = df > 0 ? idfOf(df) : 0;
        out.push(f);
        return out;
      }
      const seen = new Set();
      for (let i = 0; i < text.length - 1; i++) {
        const bg = text.slice(i, i + 2);
        if (seen.has(bg)) continue;
        seen.add(bg);
        const df = dfOf(bg);
        if (df > 0) {
          const f = makeFeature('tok', bg, weight, primary);
          f.idf = idfOf(df);
          out.push(f);
        }
      }
      if (!out.length) {
        const f = makeFeature('sub', text, weight, primary);
        const df = substringDf(text);
        f.idf = df > 0 ? idfOf(df) : 0;
        out.push(f);
      }
      return out;
    }

    function makeExpansionFeatures(term, weight) {
      const out = [];
      const t = String(term || '').trim().toLowerCase();
      if (!t) return out;
      if (/\s/.test(t)) {
        const f = makeFeature('phrase', t, weight, false);
        const df = substringDf(t);
        f.idf = df > 0 ? idfOf(df) : 0;
        out.push(f);
        return out;
      }
      const pieces = t.match(/[\u3400-\u4dbf\u4e00-\u9fff]+|[a-z0-9][a-z0-9_./+#-]*/g) || [];
      for (const p of pieces) {
        if (CJK_RE.test(p[0])) {
          const f = makeFeature('phrase', p, weight, false);
          const df = substringDf(p);
          f.idf = df > 0 ? idfOf(df) : 0;
          out.push(f);
        } else {
          const f = makeAsciiFeature(p.replace(/[._/#-]+$/, ''), weight, false);
          f.kind = 'ascii';
          out.push(f);
        }
      }
      return out;
    }

    function makePhraseComponent(text) {
      const t = normalizeSpace(text).toLowerCase();
      const f = makeFeature('phrase', t, 1.0, true);
      const df = substringDf(t);
      f.idf = df > 0 ? idfOf(df) : 0;
      return { kind: 'phrase', text: t, original: text, features: [f], totalWeight: 0 };
    }

    function makeAsciiComponent(text) {
      const f = makeAsciiFeature(text, 1, true);
      const features = [f];
      const syn = SYNONYMS[text];
      if (syn) {
        for (const term of syn) {
          for (const ef of makeExpansionFeatures(term, 0.42)) features.push(ef);
        }
      }
      return { kind: 'ascii', text: text, original: text, features: features, totalWeight: f.idf };
    }

    function makeCjkComponent(run) {
      const cleaned = cleanCjk(run);
      const features = [];
      let totalWeight = 0;
      if (cleaned.length <= 2) {
        for (const f of makeCjkFeatures(cleaned, 1, true)) {
          features.push(f);
          totalWeight += f.idf;
        }
        const pf = makeFeature('phrase', cleaned, 0.95, false);
        const pdf = substringDf(cleaned);
        pf.idf = pdf > 0 ? idfOf(pdf) : 0;
        if (pf.idf > 0) features.push(pf);
      } else {
        // Full phrase is the primary match; bigrams are lower-weight primaries
        // so that a doc must contain the phrase or most of its bigrams.
        const pf = makeFeature('phrase', cleaned, 1.0, true);
        const pdf = substringDf(cleaned);
        pf.idf = pdf > 0 ? idfOf(pdf) : 0;
        if (pf.idf > 0) {
          features.push(pf);
          totalWeight += pf.idf;
        }
        const seen = new Set();
        for (let i = 0; i < cleaned.length - 1; i++) {
          const bg = cleaned.slice(i, i + 2);
          if (seen.has(bg)) continue;
          seen.add(bg);
          const df = dfOf(bg);
          if (df > 0) {
            const f = makeFeature('tok', bg, 0.35, true);
            f.idf = idfOf(df);
            features.push(f);
            totalWeight += f.idf * 0.35;
          }
        }
        if (!features.length) {
          const f = makeFeature('sub', cleaned, 1.0, true);
          const df = substringDf(cleaned);
          f.idf = df > 0 ? idfOf(df) : 0;
          features.push(f);
          totalWeight += f.idf;
        }
      }
      const syn = SYNONYMS[run] || SYNONYMS[cleaned];
      if (syn) {
        for (const term of syn) {
          for (const ef of makeExpansionFeatures(term, 0.42)) features.push(ef);
        }
      }
      return { kind: 'cjk', text: cleaned, original: run, features: features, totalWeight: totalWeight };
    }

    function matchFeature(doc, f) {
      const e = doc.__e;
      let matched = false, score = 0;
      if (f.kind === 'ascii') {
        const toks = f.tokens || [];
        if (toks.length) {
          for (const key of FIELD_KEYS) {
            const map = e.maps[key];
            let cnt = 0;
            for (let i = 0; i < toks.length; i++) cnt += map.get(toks[i]) || 0;
            if (cnt) {
              matched = true;
              score += FIELD_WEIGHTS[key] * bm25Tf(cnt, e.lens[key], avgs[key]);
            }
          }
          if (score > 0) score *= (f.idf > 0 ? f.idf : 3.0);
        }
        const t = f.text;
        const pmult = f.idf > 0 ? f.idf : 3.0;
        let pyScore = 0;
        if (t.length >= 3 && e.pyt && e.pyt.indexOf(t) !== -1) pyScore = 8.0;
        else if (t.length >= 2 && t.length <= 8 && initialsMatch(e.pyti, t)) pyScore = 7.0;
        if (t.length >= 3 && e.pyk && e.pyk.indexOf(t) !== -1) pyScore = Math.max(pyScore, 3.2);
        else if (t.length >= 2 && t.length <= 8 && initialsMatch(e.pyki, t)) pyScore = Math.max(pyScore, 2.8);
        if (t.length >= 3 && !pyScore && e.py && e.py.indexOf(t) !== -1) pyScore = 2.6;
        else if (t.length >= 2 && t.length <= 8 && !pyScore && initialsMatch(e.pyi, t)) pyScore = 2.2;
        if (pyScore > 0) {
          matched = true;
          score += pyScore * pmult;
        }
        if (matched && !score) score = 1;
        return { matched: matched, score: score };
      }
      if (f.kind === 'tok') {
        for (const key of FIELD_KEYS) {
          const cnt = e.maps[key].get(f.text) || 0;
          if (cnt) {
            matched = true;
            score += FIELD_WEIGHTS[key] * bm25Tf(cnt, e.lens[key], avgs[key]);
          }
        }
        return { matched: matched, score: score * f.idf };
      }
      const term = f.text;
      let total = 0;
      for (const key of FIELD_KEYS) {
        const low = e.lower[key];
        const cnt = countOccurrences(low, term);
        if (cnt) {
          total += FIELD_WEIGHTS[key] * bm25Tf(cnt, e.lens[key], avgs[key]);
          matched = true;
        }
      }
      const mult = f.kind === 'phrase' ? 1.5 : 1.0;
      return { matched: matched, score: total * (f.idf || 0) * mult };
    }

    function parseQuery(raw) {
      const text = String(raw || '').trim();
      if (!text) return null;
      const comps = [];
      const groupRe = /"([^"]+)"|([^\s,，;；、]+)/g;
      let gm;
      while ((gm = groupRe.exec(text))) {
        const phrase = gm[1];
        const body = phrase !== undefined ? phrase : gm[2];
        if (!body) continue;
        if (phrase !== undefined) {
          comps.push(makePhraseComponent(phrase));
          continue;
        }
        const runRe = /[\u3400-\u4dbf\u4e00-\u9fff]+|[a-zA-Z0-9][a-zA-Z0-9_./+#-]*/g;
        let rm;
        while ((rm = runRe.exec(body))) {
          const seg = rm[0];
          if (CJK_RE.test(seg[0])) {
            comps.push(makeCjkComponent(seg));
          } else {
            const t = seg.replace(/[._/#-]+$/, '').toLowerCase();
            if (t) comps.push(makeAsciiComponent(t));
          }
        }
      }
      if (!comps.length) comps.push(makePhraseComponent(text));
      return { raw: text, lower: text.toLowerCase(), comps: comps };
    }

    function evaluate(pool, parsed, relaxed) {
      const out = [];
      const rawLower = parsed.lower.trim();
      for (const doc of pool) {
        let score = 0, matchedPrimary = 0, totalPrimary = 0, matchedComps = 0;
        for (const comp of parsed.comps) {
          let compMatched = false;
          let expScore = 0;
          for (const f of comp.features) {
            const m = matchFeature(doc, f);
            if (!m.matched) continue;
            if (f.primary) {
              compMatched = true;
              score += m.score * f.weight;
              if (f.idf > 0) matchedPrimary += f.idf * f.weight;
            } else {
              expScore += m.score * f.weight;
            }
          }
          if (compMatched) {
            matchedComps++;
            score += expScore;
          }
          totalPrimary += comp.totalWeight || 0;
        }
        if (!(relaxed ? matchedComps > 0 : matchedComps === parsed.comps.length)) continue;
        const cov = totalPrimary > 0 ? Math.min(1, matchedPrimary / totalPrimary) : 1;
        if (!relaxed && totalPrimary > 0 && cov < MIN_COVERAGE) continue;
        let finalScore = score * (0.6 + 0.4 * cov);
        const e = doc.__e;
        if (rawLower.length >= 2) {
          if (doc.id.toLowerCase() === rawLower || e.lower.title === rawLower) finalScore = finalScore * 1.4 + 20;
          else if (e.lower.title.indexOf(rawLower) !== -1) finalScore += 12;
        }
        if (finalScore > 0) out.push({ doc: doc, score: finalScore, coverage: cov });
      }
      out.sort(function (a, b) {
        if (b.score !== a.score) return b.score - a.score;
        const ra = TYPE_RANK[a.doc.type] || 99, rb = TYPE_RANK[b.doc.type] || 99;
        if (ra !== rb) return ra - rb;
        return a.doc.title.length - b.doc.title.length;
      });
      return out;
    }

    function editDistance(a, b, max) {
      if (Math.abs(a.length - b.length) > max) return max + 1;
      const prev = new Array(b.length + 1);
      const cur = new Array(b.length + 1);
      for (let j = 0; j <= b.length; j++) prev[j] = j;
      for (let i = 1; i <= a.length; i++) {
        cur[0] = i;
        let rowMin = cur[0];
        for (let j = 1; j <= b.length; j++) {
          const cost = a[i - 1] === b[j - 1] ? 0 : 1;
          cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
          if (cur[j] < rowMin) rowMin = cur[j];
        }
        if (rowMin > max) return max + 1;
        for (let j = 0; j <= b.length; j++) prev[j] = cur[j];
      }
      return prev[b.length];
    }

    function suggestCorrection(raw) {
      const words = String(raw || '').toLowerCase().match(/[a-z][a-z0-9_-]{3,}/g);
      if (!words) return null;
      let corrected = String(raw).trim();
      let changed = false;
      for (const w of words) {
        if (SYNONYMS[w] || matchAsciiTokens(w).length) continue;
        const max = w.length <= 5 ? 1 : 2;
        let best = null, bestDist = max + 1, bestDf = -1;
        for (let i = 0; i < fuzzyList.length; i++) {
          const cand = fuzzyList[i];
          if (Math.abs(cand.length - w.length) > max) continue;
          const d = editDistance(w, cand, max);
          if (d < bestDist || (d === bestDist && d <= max && (fuzzyMap.get(cand) || 0) > bestDf)) {
            best = cand; bestDist = d; bestDf = fuzzyMap.get(cand) || 0;
          }
        }
        if (best && bestDist <= max && best !== w) {
          const re = new RegExp('(^|[^a-z0-9_])' + escapeRegExp(w) + '(?=$|[^a-z0-9_])', 'i');
          corrected = corrected.replace(re, '$1' + best);
          changed = true;
        }
      }
      return changed ? corrected : null;
    }

    function highlightTerms(parsed) {
      const seen = new Set();
      const out = [];
      function add(t) {
        if (!t) return;
        t = normalizeSpace(t);
        if (t.length < 2) return;
        const k = t.toLowerCase();
        if (!seen.has(k)) { seen.add(k); out.push(t); }
      }
      for (const comp of parsed.comps) {
        if (comp.original) add(comp.original);
        if (comp.text) add(comp.text);
        for (const f of comp.features) {
          if (f.kind === 'tok' || f.kind === 'phrase' || f.kind === 'sub') add(f.text);
          else if (f.kind === 'ascii' && f.text && f.text.length >= 2) add(f.text);
        }
      }
      return out.sort(function (a, b) { return b.length - a.length; }).slice(0, 80);
    }

    function highlightHtml(text, terms) {
      const s = String(text == null ? '' : text);
      const list = (terms || []).filter(function (t) { return t && t.length >= 2; })
        .sort(function (a, b) { return b.length - a.length; });
      if (!list.length) return escapeHtml(s);
      const re = new RegExp('(' + list.map(escapeRegExp).join('|') + ')', 'gi');
      let out = '', last = 0, count = 0, m;
      while ((m = re.exec(s))) {
        if (m[0] === '') { re.lastIndex++; continue; }
        out += escapeHtml(s.slice(last, m.index)) + '<mark>' + escapeHtml(m[0]) + '</mark>';
        last = m.index + m[0].length;
        count++;
        if (count >= 40) break;
      }
      out += escapeHtml(s.slice(last));
      return out;
    }

    function makeSnippet(doc, terms, maxLen) {
      const limit = maxLen || 230;
      const text = normalizeSpace(doc.text || '');
      const desc = normalizeSpace(doc.desc || '');
      if (!text) return desc.slice(0, limit);
      const lower = text.toLowerCase();
      let idx = -1;
      const sorted = (terms || []).filter(function (t) { return t && t.length >= 2; })
        .sort(function (a, b) { return b.length - a.length; });
      for (const t of sorted) {
        const i = lower.indexOf(t.toLowerCase());
        if (i !== -1 && (idx === -1 || i < idx)) idx = i;
      }
      if (idx === -1) {
        if (desc) return desc.length > limit ? desc.slice(0, limit) + '…' : desc;
        idx = 0;
      }
      let start = Math.max(0, idx - 62);
      let end = Math.min(text.length, start + limit);
      if (end < text.length) {
        const sp = text.lastIndexOf(' ', end);
        if (sp > start + limit * 0.6) end = sp;
      }
      return (start > 0 ? '…' : '') + text.slice(start, end).trim() + (end < text.length ? '…' : '');
    }

    function search(rawQuery, filters) {
      const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      const q = String(rawQuery == null ? '' : rawQuery).trim();
      const flt = filters || {};
      const project = flt.project || '';
      const type = flt.type || '';
      const pool = docs.filter(function (d) {
        const projectOk = !project || (project === '__general' ? !d.project : d.project === project);
        return projectOk && (!type || d.type === type);
      });
      if (!q) {
        if (!project && !type) {
          return { results: [], total: 0, tookMs: 0, browse: false, query: '' };
        }
        const sorted = pool.slice().sort(function (a, b) {
          const ra = TYPE_RANK[a.type] || 99, rb = TYPE_RANK[b.type] || 99;
          if (ra !== rb) return ra - rb;
          return a.title.localeCompare(b.title, 'zh-Hans-CN');
        });
        return {
          results: sorted.map(function (d) { return { doc: d, score: 0, coverage: 1 }; }),
          total: sorted.length, tookMs: 0, browse: true, query: '', terms: [], relaxed: false, corrected: null
        };
      }
      let parsed = parseQuery(q);
      let res = evaluate(pool, parsed, false);
      let relaxed = false, corrected = null;
      if (!res.length && parsed.comps.length > 1) {
        res = evaluate(pool, parsed, true);
        relaxed = res.length > 0;
      }
      if (!res.length) {
        const corr = suggestCorrection(q);
        if (corr) {
          const parsed2 = parseQuery(corr);
          let res2 = evaluate(pool, parsed2, false);
          let rel2 = false;
          if (!res2.length && parsed2.comps.length > 1) {
            res2 = evaluate(pool, parsed2, true);
            rel2 = res2.length > 0;
          }
          if (res2.length) {
            parsed = parsed2; res = res2; corrected = corr; relaxed = rel2;
          }
        }
      }
      const terms = highlightTerms(parsed);
      const t1 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      return {
        results: res, total: res.length, tookMs: Math.max(0, t1 - t0),
        browse: false, query: q, terms: terms, relaxed: relaxed, corrected: corrected
      };
    }

    function facets() {
      const byProject = {}, byType = {};
      for (const d of docs) {
        byProject[d.project || ''] = (byProject[d.project || ''] || 0) + 1;
        byType[d.type] = (byType[d.type] || 0) + 1;
      }
      return { byProject: byProject, byType: byType };
    }

    return {
      docs: docs,
      search: search,
      facets: facets,
      highlightHtml: highlightHtml,
      makeSnippet: makeSnippet,
      tokenize: tokenize,
      stats: { docs: docs.length, wikiPages: data.wikiPages, skillCount: data.skillCount, generated: data.generated }
    };
  }

  global.AscendSearchCore = {
    createEngine: createEngine,
    tokenize: tokenize,
    escapeHtml: escapeHtml
  };
})(typeof window !== 'undefined' ? window : globalThis);
