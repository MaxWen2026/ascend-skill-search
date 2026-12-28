/* AscendSkill search page UI (depends on search-core.js). */
(function () {
  'use strict';

  var core = window.AscendSearchCore;
  var $ = function (id) { return document.getElementById(id); };
  var PAGE_SIZE = 20;
  var HISTORY_KEY = 'ascend_skill_search_history_v1';

  var HOT_SEARCHES = [
    { label: '量化调优', q: '量化调优' },
    { label: '精度不对', q: '精度不对' },
    { label: '推理优化', q: '推理优化' },
    { label: 'OOM / 爆显存', q: 'oom' },
    { label: '模型迁移', q: '模型迁移' },
    { label: 'Profiling', q: 'Profiling' },
    { label: 'ATK 测试', q: 'ATK 测试' },
    { label: '远程执行', q: '远程执行' },
    { label: 'Tiling 设计', q: 'Tiling 设计' },
    { label: 'msProbe', q: 'msProbe' },
    { label: 'RL 训推一致', q: 'RL 一致性' },
    { label: 'Ascend C', q: 'Ascend C' }
  ];

  var PROJECT_TABS = [
    { key: 'all', label: '全部' },
    { key: 'cannbot', label: 'CANNBot' },
    { key: 'msagent', label: 'msagent' },
    { key: 'ling', label: 'ling' },
    { key: 'squadron', label: 'Operator-Squadron' },
    { key: 'general', label: '综合 / 通用' }
  ];

  var TYPE_ORDER = ['skill', 'topic', 'hub', 'project', 'plugin', 'learn', 'guide', 'index', 'page'];

  var els = {
    q: $('q'), form: $('search-form'), clearBtn: $('clear-btn'), searchBtn: $('search-btn'),
    hotChips: $('hot-chips'), filters: $('filters'), projectChips: $('project-chips'),
    typeChips: $('type-chips'), status: $('status'), notice: $('notice'),
    welcome: $('welcome'), statGrid: $('stat-grid'), browseGrid: $('browse-grid'),
    historyCard: $('history-card'), historyChips: $('history-chips'),
    results: $('results'), moreWrap: $('more-wrap'), moreBtn: $('more-btn'), moreInfo: $('more-info'),
    error: $('error'), errorDetail: $('error-detail'), retryBtn: $('retry-btn'),
    live: $('live'), genDate: $('gen-date'), footerMeta: $('footer-meta'),
    wikiHome: $('wiki-home-link'), searchCenter: $('wiki-search-center-link')
  };

  var loadingHtml = els.status.innerHTML;
  var state = {
    engine: null, data: null, facets: null, ready: false,
    q: '', project: 'all', type: 'all',
    result: null, shown: PAGE_SIZE, activeIndex: -1
  };
  var debounceTimer = null;

  // ---- small helpers -------------------------------------------------------
  function esc(s) { return core.escapeHtml(s); }

  function getHistory() {
    try {
      var arr = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
      return Array.isArray(arr) ? arr.filter(function (x) { return typeof x === 'string'; }).slice(0, 8) : [];
    } catch (e) { return []; }
  }
  function addHistory(q) {
    q = String(q || '').trim();
    if (!q) return;
    var list = getHistory().filter(function (x) { return x !== q; });
    list.unshift(q);
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 8))); } catch (e) { /* ignore */ }
  }
  function clearHistory() {
    try { localStorage.removeItem(HISTORY_KEY); } catch (e) { /* ignore */ }
  }

  function projectLabel(key) {
    if (key === 'general') return '综合 / 通用';
    return (state.data && state.data.projectNames && state.data.projectNames[key]) || key;
  }
  function typeLabel(key) {
    return (state.data && state.data.typeLabels && state.data.typeLabels[key]) || key;
  }

  function chipHtml(label, attrs, active, count) {
    var cnt = (count == null) ? '' : '<span class="cnt">' + count + '</span>';
    return '<button type="button" class="chip' + (active ? ' active' : '') + '" aria-pressed="' + (active ? 'true' : 'false') + '" ' + attrs + '>' + esc(label) + cnt + '</button>';
  }

  // ---- URL sync ------------------------------------------------------------
  function syncUrl() {
    var p = new URLSearchParams();
    var q = state.q.trim();
    if (q) p.set('q', q);
    if (state.project !== 'all') p.set('project', state.project);
    if (state.type !== 'all') p.set('type', state.type);
    var qs = p.toString();
    var url = location.pathname + (qs ? '?' + qs : '');
    try { history.replaceState(null, '', url); } catch (e) { /* ignore */ }
  }

  function applyUrl() {
    var p = new URLSearchParams(location.search);
    var q = (p.get('q') || '').slice(0, 300);
    var proj = p.get('project') || 'all';
    if (!PROJECT_TABS.some(function (t) { return t.key === proj; })) proj = 'all';
    var typ = p.get('type') || 'all';
    if (typ !== 'all' && TYPE_ORDER.indexOf(typ) === -1) typ = 'all';
    state.q = q;
    els.q.value = q;
    els.clearBtn.hidden = !q;
    state.project = proj;
    state.type = typ;
    state.shown = PAGE_SIZE;
    state.activeIndex = -1;
  }

  // ---- static chrome -------------------------------------------------------
  function renderHot() {
    els.hotChips.innerHTML = HOT_SEARCHES.map(function (h) {
      return '<button type="button" class="chip" data-q="' + esc(h.q) + '">' + esc(h.label) + '</button>';
    }).join('');
  }

  function renderFilters() {
    var facets = state.facets;
    var total = state.engine.docs.length;
    els.projectChips.innerHTML = PROJECT_TABS.map(function (t) {
      var count = t.key === 'all' ? total : (t.key === 'general' ? (facets.byProject[''] || 0) : (facets.byProject[t.key] || 0));
      return chipHtml(t.label, 'data-project="' + esc(t.key) + '"', state.project === t.key, count);
    }).join('');
    var types = TYPE_ORDER.filter(function (k) { return facets.byType[k]; });
    var html = chipHtml('全部', 'data-type="all"', state.type === 'all', total);
    html += types.map(function (k) {
      return chipHtml(typeLabel(k), 'data-type="' + esc(k) + '"', state.type === k, facets.byType[k]);
    }).join('');
    els.typeChips.innerHTML = html;
  }

  function renderHistory() {
    var list = getHistory();
    els.historyCard.hidden = !list.length;
    els.historyChips.innerHTML = list.map(function (q) {
      return '<button type="button" class="chip" data-q="' + esc(q) + '">' + esc(q) + '</button>';
    }).join('');
  }

  function renderWelcome() {
    els.statGrid.innerHTML =
      '<div class="stat"><b>' + state.data.pagesIndexed + '</b><span>已索引内容页</span></div>' +
      '<div class="stat"><b>' + state.data.skillCount + '</b><span>Skill 条目</span></div>' +
      '<div class="stat"><b>4</b><span>开源项目</span></div>' +
      '<div class="stat"><b>10</b><span>全局能力主题</span></div>';

    var facets = state.facets;
    var projectChips = PROJECT_TABS.filter(function (t) { return t.key !== 'all'; }).map(function (t) {
      var count = t.key === 'general' ? (facets.byProject[''] || 0) : (facets.byProject[t.key] || 0);
      return '<button type="button" class="chip" data-browse-project="' + esc(t.key) + '">' + esc(t.label) + '<span class="cnt">' + count + '</span></button>';
    }).join('');
    var typeChips = TYPE_ORDER.filter(function (k) { return facets.byType[k]; }).map(function (k) {
      return '<button type="button" class="chip" data-browse-type="' + esc(k) + '">' + esc(typeLabel(k)) + '<span class="cnt">' + facets.byType[k] + '</span></button>';
    }).join('');
    els.browseGrid.innerHTML =
      '<div class="browse-card"><h2>按项目浏览 <small>点击即列出该项目全部页面</small></h2><div class="chips">' + projectChips + '</div></div>' +
      '<div class="browse-card"><h2>按类型浏览 <small>Skill / 主题 / Hub / 插件 / 指南等</small></h2><div class="chips">' + typeChips + '</div></div>';
    renderHistory();
  }

  function bindStaticEvents() {
    els.form.addEventListener('submit', function (e) {
      e.preventDefault();
      clearTimeout(debounceTimer);
      var q = els.q.value.trim();
      els.q.value = q;
      state.q = q;
      els.clearBtn.hidden = !q;
      state.shown = PAGE_SIZE;
      addHistory(q);
      syncUrl();
      render(true);
      scrollResultsTop();
      if (window.innerWidth <= 720) els.q.blur();
    });

    els.q.addEventListener('input', function () {
      state.q = els.q.value;
      els.clearBtn.hidden = !state.q;
      state.shown = PAGE_SIZE;
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(function () {
        state.activeIndex = -1;
        syncUrl();
        render(true);
      }, 110);
    });

    els.clearBtn.addEventListener('click', function () {
      clearTimeout(debounceTimer);
      els.q.value = '';
      state.q = '';
      els.clearBtn.hidden = true;
      state.shown = PAGE_SIZE;
      syncUrl();
      render(true);
      els.q.focus();
    });

    els.filters.addEventListener('click', function (e) {
      var pb = e.target.closest('[data-project]');
      if (pb) { setFilter('project', pb.getAttribute('data-project')); return; }
      var tb = e.target.closest('[data-type]');
      if (tb) { setFilter('type', tb.getAttribute('data-type')); }
    });

    els.welcome.addEventListener('click', function (e) {
      var pb = e.target.closest('[data-browse-project]');
      if (pb) { setFilter('project', pb.getAttribute('data-browse-project')); scrollResultsTop(); return; }
      var tb = e.target.closest('[data-browse-type]');
      if (tb) { setFilter('type', tb.getAttribute('data-browse-type')); scrollResultsTop(); return; }
      if (e.target.closest('#clear-history')) { clearHistory(); renderHistory(); }
    });

    els.moreBtn.addEventListener('click', function () {
      state.shown += PAGE_SIZE;
      state.activeIndex = -1;
      render(false);
    });

    els.retryBtn.addEventListener('click', function () { loadIndex(); });

    els.results.addEventListener('click', function (e) {
      var a = e.target.closest('a');
      if (a) addHistory(state.q.trim());
    });

    document.addEventListener('click', function (e) {
      var qb = e.target.closest('[data-q]');
      if (qb && !qb.closest('.result-card')) {
        e.preventDefault();
        setQuery(qb.getAttribute('data-q'));
        scrollResultsTop();
        return;
      }
      var cf = e.target.closest('[data-clear-filters]');
      if (cf) {
        e.preventDefault();
        state.project = 'all';
        state.type = 'all';
        state.shown = PAGE_SIZE;
        syncUrl();
        render(true);
        scrollResultsTop();
      }
    });

    window.addEventListener('popstate', function () {
      if (!state.ready) return;
      applyUrl();
      render(true);
    });
  }

  // ---- state changes -------------------------------------------------------
  function setQuery(q) {
    clearTimeout(debounceTimer);
    q = String(q == null ? '' : q);
    state.q = q;
    els.q.value = q;
    els.clearBtn.hidden = !q;
    state.shown = PAGE_SIZE;
    state.activeIndex = -1;
    if (q.trim()) addHistory(q.trim());
    syncUrl();
    render(true);
  }

  function setFilter(kind, key) {
    state[kind] = key;
    state.shown = PAGE_SIZE;
    state.activeIndex = -1;
    syncUrl();
    render(true);
  }

  function scrollResultsTop() {
    if (els.welcome.hidden && els.results.hidden) return;
    var y = window.pageYOffset || document.documentElement.scrollTop || 0;
    var anchor = els.welcome.hidden ? els.filters : els.welcome;
    var top = Math.max(0, anchor.getBoundingClientRect().top + y - 10);
    if (Math.abs(y - top) > 40) window.scrollTo({ top: top, behavior: 'smooth' });
  }

  // ---- rendering -----------------------------------------------------------
  function renderStatus(q, r, hasFilter) {
    if (r.browse) {
      var parts = [];
      if (state.project !== 'all') parts.push('项目：' + projectLabel(state.project));
      if (state.type !== 'all') parts.push('类型：' + typeLabel(state.type));
      els.status.innerHTML = '浏览 <strong>' + esc(parts.join(' · ')) + '</strong>，共 <strong>' + r.total + '</strong> 条';
      return;
    }
    if (r.total === 0) {
      els.status.innerHTML = '没有找到与 <strong>“' + esc(q) + '”</strong> 相关的结果';
      return;
    }
    els.status.innerHTML = '找到约 <strong>' + r.total + '</strong> 条结果' +
      (hasFilter ? '（已按筛选过滤）' : '') +
      ' <span class="took">· 用时 ' + (Math.round(r.tookMs * 10) / 10) + ' 毫秒</span>';
  }

  function renderNotice(r) {
    var parts = [];
    if (r.corrected) {
      parts.push('已自动纠正为 <a href="#" data-q="' + esc(r.corrected) + '">“' + esc(r.corrected) + '”</a> 的搜索结果。');
    }
    if (r.relaxed) {
      parts.push('部分关键词没有同时命中，已放宽为匹配任一关键词，并按相关度排序。');
    }
    return parts.join(' ');
  }

  function cardHtml(item, terms, index) {
    var doc = item.doc;
    var hasTerms = terms && terms.length;
    var titleHtml = hasTerms ? state.engine.highlightHtml(doc.title, terms) : esc(doc.title);
    var snippet = state.engine.makeSnippet(doc, terms);
    var snippetHtml = hasTerms ? state.engine.highlightHtml(snippet, terms) : esc(snippet);
    var badges = '<span class="badge type-' + esc(doc.type) + '">' + esc(typeLabel(doc.type)) + '</span>';
    if (doc.project) badges += '<span class="badge dim">' + esc(projectLabel(doc.project)) + '</span>';
    if (doc.topic) badges += '<span class="badge dim">' + esc(doc.topic) + '</span>';
    if (doc.category && doc.category !== typeLabel(doc.type)) badges += '<span class="badge dim">' + esc(doc.category) + '</span>';
    return '<article class="result-card" data-idx="' + index + '" data-id="' + esc(doc.id) + '">' +
      '<div class="result-top">' + badges + '</div>' +
      '<h2 class="result-title"><a href="' + esc(doc.url) + '" target="_blank" rel="noopener">' + titleHtml + '</a></h2>' +
      '<p class="result-snippet">' + snippetHtml + '</p>' +
      '<div class="result-meta"><span class="path">wiki / ' + esc(doc.id) + '</span>' +
      '<a class="open" href="' + esc(doc.url) + '" target="_blank" rel="noopener">打开 Wiki 原文 ↗</a></div>' +
      '</article>';
  }

  function emptyHtml(q, hasFilter) {
    var hot = HOT_SEARCHES.slice(0, 8).map(function (h) {
      return '<button type="button" class="chip" data-q="' + esc(h.q) + '">' + esc(h.label) + '</button>';
    }).join('');
    var filtersBtn = hasFilter
      ? '<p><button type="button" class="chip" data-clear-filters>清除筛选条件</button></p>'
      : '';
    var head = q ? '没有找到与“' + esc(q) + '”相关的结果' : '当前筛选条件下没有页面';
    var lead = q
      ? '可以试试：换一个更短的关键词、检查英文拼写、使用拼音（如 <code>lianghua</code>），或者点击下面的热门搜索。'
      : '该筛选组合下没有匹配页面，试试清除筛选条件。';
    return '<div class="empty-card">' +
      '<h2>' + head + '</h2>' +
      '<p>' + lead + '</p>' +
      (q ? '<div class="chips">' + hot + '</div>' : '') +
      filtersBtn +
      '<p class="empty-foot">也可以直接浏览 <a href="' + esc(state.data.wikiBase) + 'topics" target="_blank" rel="noopener">10 个能力主题</a> 或 <a href="' + esc(state.data.wikiBase) + 'Home" target="_blank" rel="noopener">Wiki 首页</a>。</p>' +
      '</div>';
  }

  function render(resetShown) {
    if (!state.ready) return;
    if (resetShown) { state.shown = PAGE_SIZE; state.activeIndex = -1; }
    var q = state.q.trim();
    var projFilter = state.project === 'all' ? '' : (state.project === 'general' ? '__general' : state.project);
    var typeFilter = state.type === 'all' ? '' : state.type;
    var r = state.engine.search(q, { project: projFilter, type: typeFilter });
    state.result = r;
    renderFilters();
    var hasFilter = state.project !== 'all' || state.type !== 'all';
    els.filters.hidden = false;

    if (!q && !hasFilter) {
      els.welcome.hidden = false;
      els.results.hidden = true;
      els.results.innerHTML = '';
      els.moreWrap.hidden = true;
      els.notice.hidden = true;
      els.notice.innerHTML = '';
      els.status.innerHTML = '';
      renderWelcome();
      return;
    }

    els.welcome.hidden = true;
    els.results.hidden = false;
    els.notice.hidden = true;
    els.notice.innerHTML = '';
    renderStatus(q, r, hasFilter);
    var noticeHtml = renderNotice(r);
    if (noticeHtml) { els.notice.hidden = false; els.notice.innerHTML = noticeHtml; }

    if (!r.total) {
      els.results.innerHTML = emptyHtml(q, hasFilter);
      els.moreWrap.hidden = true;
      return;
    }

    var slice = r.results.slice(0, state.shown);
    var terms = q ? r.terms : [];
    els.results.innerHTML = slice.map(function (item, i) {
      return cardHtml(item, terms, i);
    }).join('');

    if (r.total > state.shown) {
      els.moreWrap.hidden = false;
      els.moreBtn.hidden = false;
      els.moreBtn.textContent = '加载更多结果（还有 ' + (r.total - state.shown) + ' 条）';
      els.moreInfo.textContent = '已显示 ' + state.shown + ' / ' + r.total;
    } else if (r.total > PAGE_SIZE) {
      els.moreWrap.hidden = false;
      els.moreBtn.hidden = true;
      els.moreInfo.textContent = '已显示全部 ' + r.total + ' 条结果';
    } else {
      els.moreWrap.hidden = true;
    }
  }

  // ---- keyboard navigation -------------------------------------------------
  function isTyping(el) {
    if (!el) return false;
    var tag = (el.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable === true;
  }

  function setActive(idx) {
    var prev = els.results.querySelector('.result-card.active');
    if (prev) prev.classList.remove('active');
    state.activeIndex = idx;
    if (idx < 0) { els.live.textContent = ''; return; }
    var cards = els.results.querySelectorAll('.result-card');
    if (idx >= cards.length) return;
    var card = cards[idx];
    card.classList.add('active');
    if (card.scrollIntoView) card.scrollIntoView({ block: 'nearest' });
    var a = card.querySelector('.result-title a');
    els.live.textContent = (a ? a.textContent : '') + '，按回车打开';
  }

  function bindKeyboard() {
    document.addEventListener('keydown', function (e) {
      var typing = isTyping(e.target);
      if ((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K'))) {
        e.preventDefault();
        els.q.focus();
        els.q.select();
        return;
      }
      if (e.key === 'Escape') {
        if (state.activeIndex >= 0) { setActive(-1); return; }
        if (e.target === els.q && els.q.value) {
          clearTimeout(debounceTimer);
          els.q.value = '';
          state.q = '';
          els.clearBtn.hidden = true;
          state.shown = PAGE_SIZE;
          syncUrl();
          render(true);
        }
        return;
      }
      if (els.results.hidden) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (typing && e.target !== els.q) return;
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        var cards = els.results.querySelectorAll('.result-card');
        if (!cards.length) return;
        if (e.target === els.q && e.key === 'ArrowUp') return;
        e.preventDefault();
        var next = state.activeIndex + (e.key === 'ArrowDown' ? 1 : -1);
        if (next < 0) { setActive(-1); return; }
        if (next >= cards.length) {
          if (state.result && state.result.total > state.shown && e.key === 'ArrowDown') {
            els.moreBtn.click();
            cards = els.results.querySelectorAll('.result-card');
          }
          next = cards.length - 1;
        }
        if (next >= 0) setActive(next);
        return;
      }
      if (e.key === 'Enter' && state.activeIndex >= 0 && !typing) {
        var card = els.results.querySelector('.result-card[data-idx="' + state.activeIndex + '"]');
        if (card) {
          var a = card.querySelector('.result-title a');
          if (a) {
            e.preventDefault();
            addHistory(state.q.trim());
            window.open(a.href, '_blank', 'noopener');
          }
        }
      }
    });
  }

  // ---- boot ----------------------------------------------------------------
  function loadIndex() {
    state.ready = false;
    els.error.hidden = true;
    els.welcome.hidden = true;
    els.results.hidden = true;
    els.moreWrap.hidden = true;
    els.notice.hidden = true;
    els.filters.hidden = true;
    els.status.style.display = '';
    els.status.innerHTML = loadingHtml;

    fetch('search-index.json', { cache: 'no-cache' }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + (res.statusText || ''));
      return res.json();
    }).then(function (data) {
      if (!data || !Array.isArray(data.docs)) throw new Error('索引格式不正确');
      var engine = core.createEngine(data);
      state.engine = engine;
      state.data = data;
      state.facets = engine.facets();
      state.ready = true;
      state.result = null;
      els.status.innerHTML = '';
      if (data.generated) els.genDate.textContent = data.generated;
      if (data.wikiHome) els.wikiHome.href = data.wikiHome;
      if (data.wikiBase) {
        els.wikiHome.href = data.wikiBase + 'Home';
        els.searchCenter.href = data.wikiBase + 'search-center';
      }
      if (data.pagesIndexed && data.wikiPages) {
        els.footerMeta.textContent = '纯前端静态搜索，无需后端；索引覆盖 ' + data.pagesIndexed + ' / ' + data.wikiPages + ' 页，生成于 ' + (data.generated || '—') + '。';
      }
      renderHot();
      applyUrl();
      renderFilters();
      renderWelcome();
      render(true);
    }).catch(function (err) {
      els.status.innerHTML = '';
      els.status.style.display = 'none';
      els.results.hidden = true;
      els.moreWrap.hidden = true;
      els.error.hidden = false;
      els.errorDetail.textContent = '错误信息：' + (err && err.message ? err.message : String(err));
      if (window.console) console.error('搜索索引加载失败：', err);
    });
  }

  function init() {
    renderHot();
    bindStaticEvents();
    bindKeyboard();
    loadIndex();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
