'use strict';
/*
 * Gráficos em SVG puro, sem biblioteca.
 * - line(): evolução de saldo (linha 2px, área até o zero; abaixo do zero com hachura vermelha)
 * - bars(): barras verticais (positivo/negativo), cantos arredondados só na ponta do dado
 * Todos têm cruz/realce + tooltip no mouse/toque e setas do teclado.
 * Negativo nunca é só cor: fica abaixo da linha "R$ 0" (rotulada) e ganha hachura.
 */
const Charts = (() => {
  const NS = 'http://www.w3.org/2000/svg';
  let seq = 0;

  function s(tag, attrs, ...kids) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) if (v != null) el.setAttribute(k, v);
    for (const k of kids.flat()) if (k != null) el.append(k);
    return el;
  }

  /** marcas "redondas" para o eixo: 0, 500, 1.000... */
  function niceTicks(min, max, count = 4) {
    const span = max - min || 1;
    const raw = span / count;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((st) => span / st <= count) || 10 * mag;
    const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
    const ticks = [];
    for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v));
    return ticks;
  }

  const axisMoney = (c) => (c === 0 ? 'R$ 0' : (c < 0 ? '−' : '') + 'R$ ' + Money.compact(Math.abs(c)));

  function defs(id) {
    return s('defs', null,
      s('pattern', { id: `hatch-${id}`, width: 6, height: 6, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
        s('rect', { width: 6, height: 6, class: 'ch-hatch-bg' }),
        s('line', { x1: 0, y1: 0, x2: 0, y2: 6, class: 'ch-hatch-line' })),
      s('linearGradient', { id: `fill-${id}`, x1: 0, y1: 0, x2: 0, y2: 1 },
        s('stop', { offset: '0%', class: 'ch-fill-top' }),
        s('stop', { offset: '100%', class: 'ch-fill-bottom' })));
  }

  function tooltip(container) {
    let tip = container.querySelector('.ch-tip');
    if (!tip) {
      tip = document.createElement('div');
      tip.className = 'ch-tip';
      tip.setAttribute('role', 'status');
      container.append(tip);
    }
    tip.hidden = true;
    return tip;
  }

  function showTip(tip, container, x, y, lines) {
    tip.replaceChildren(...lines.map(([cls, text]) => {
      const d = document.createElement('div');
      d.className = cls;
      d.textContent = text;
      return d;
    }));
    tip.hidden = false;
    const w = container.clientWidth;
    const tw = tip.offsetWidth;
    tip.style.left = `${Math.min(Math.max(x - tw / 2, 4), w - tw - 4)}px`;
    tip.style.top = `${Math.max(y - tip.offsetHeight - 14, 0)}px`;
  }

  /** redesenha quando o tamanho do contêiner muda */
  function watch(container, draw) {
    container._draw = draw;
    if (!container._ro && 'ResizeObserver' in window) {
      let last = container.clientWidth;
      container._ro = new ResizeObserver(() => {
        if (Math.abs(container.clientWidth - last) > 4) { last = container.clientWidth; container._draw(); }
      });
      container._ro.observe(container);
    }
    draw();
  }

  /**
   * points: [{ label, value (centavos) | null, tip?: [linhas extras] }]
   * opts: { height, mark (índice de "hoje"), xLabels: [índices], sparkline, onPick(i), ariaLabel }
   */
  function line(container, points, opts = {}) {
    watch(container, () => drawLine(container, points, opts));
  }

  function drawLine(container, points, opts) {
    const id = ++seq;
    const spark = !!opts.sparkline;
    const W = Math.max(container.clientWidth, 120);
    const H = opts.height || 220;
    const pad = spark ? { t: 6, r: 4, b: 6, l: 4 } : { t: 14, r: 14, b: 26, l: 62 };
    const vals = points.map((p) => p.value).filter((v) => v != null);
    const svgOld = container.querySelector('svg');
    if (svgOld) svgOld.remove();
    if (!vals.length) {
      container.querySelector('.ch-empty')?.remove();
      const e = document.createElement('p');
      e.className = 'ch-empty';
      e.textContent = opts.empty || 'Sem dados para o gráfico.';
      container.append(e);
      return;
    }
    container.querySelector('.ch-empty')?.remove();
    let min = Math.min(0, ...vals), max = Math.max(0, ...vals);
    if (min === max) max = min + 100;
    const ticks = spark ? [min, max] : niceTicks(min, max);
    min = ticks[0]; max = ticks[ticks.length - 1];
    const n = points.length;
    const x = (i) => pad.l + (n === 1 ? (W - pad.l - pad.r) / 2 : (i * (W - pad.l - pad.r)) / (n - 1));
    const y = (v) => pad.t + ((max - v) * (H - pad.t - pad.b)) / (max - min);
    const y0 = y(0);

    // segmentos contínuos (dias antes do saldo inicial ficam sem linha)
    const segs = [];
    let cur = null;
    points.forEach((p, i) => {
      if (p.value == null) { cur = null; return; }
      if (!cur) segs.push((cur = []));
      cur.push([x(i), y(p.value)]);
    });
    const linePath = segs.map((sg) => 'M' + sg.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join('L')).join('');
    const areaPath = segs.map((sg) =>
      `M${sg[0][0].toFixed(1)},${y0.toFixed(1)}` + sg.map(([a, b]) => `L${a.toFixed(1)},${b.toFixed(1)}`).join('') +
      `L${sg[sg.length - 1][0].toFixed(1)},${y0.toFixed(1)}Z`).join('');

    const svg = s('svg', {
      viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: `ch ${spark ? 'ch-spark' : ''}`,
      role: 'img', 'aria-label': opts.ariaLabel || 'Gráfico de saldo',
    }, defs(id),
    s('clipPath', { id: `above-${id}` }, s('rect', { x: 0, y: 0, width: W, height: Math.max(y0, 0) })),
    s('clipPath', { id: `below-${id}` }, s('rect', { x: 0, y: y0, width: W, height: Math.max(H - y0, 0) })));

    if (!spark) {
      for (const t of ticks) {
        svg.append(s('line', { x1: pad.l, x2: W - pad.r, y1: y(t), y2: y(t), class: t === 0 ? 'ch-zero' : 'ch-grid' }));
        svg.append(s('text', { x: pad.l - 8, y: y(t) + 4, class: `ch-axis ${t === 0 ? 'ch-axis-zero' : ''}`, 'text-anchor': 'end' }, axisMoney(t)));
      }
      for (const i of opts.xLabels || []) {
        if (points[i]) svg.append(s('text', { x: x(i), y: H - 6, class: 'ch-axis', 'text-anchor': i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle' }, points[i].label));
      }
    } else if (min < 0) {
      svg.append(s('line', { x1: 0, x2: W, y1: y0, y2: y0, class: 'ch-zero' }));
    }

    svg.append(
      s('path', { d: areaPath, class: 'ch-area', fill: `url(#fill-${id})`, 'clip-path': `url(#above-${id})` }),
      s('path', { d: areaPath, class: 'ch-area-neg', fill: `url(#hatch-${id})`, 'clip-path': `url(#below-${id})` }),
      s('path', { d: linePath, class: 'ch-line' }));

    if (opts.mark != null && points[opts.mark] && !spark) {
      const mx = x(opts.mark);
      svg.append(s('line', { x1: mx, x2: mx, y1: pad.t, y2: H - pad.b, class: 'ch-mark' }),
        s('text', { x: mx + 4, y: pad.t + 10, class: 'ch-mark-label' }, opts.markLabel || 'hoje'));
    }
    // menor ponto: rótulo seletivo (não um número em cada ponto)
    if (!spark && opts.labelMin !== false) {
      let mi = -1;
      points.forEach((p, i) => { if (p.value != null && (mi < 0 || p.value < points[mi].value)) mi = i; });
      if (mi >= 0 && points[mi].value < 0) {
        svg.append(s('circle', { cx: x(mi), cy: y(points[mi].value), r: 4, class: 'ch-dot ch-dot-neg' }),
          s('text', { x: x(mi), y: y(points[mi].value) + 18, class: 'ch-min-label', 'text-anchor': 'middle' }, `menor: ${Money.format(points[mi].value)}`));
      }
    }
    container.prepend(svg);
    if (spark) return;

    // camada de interação
    const cross = s('line', { y1: pad.t, y2: H - pad.b, class: 'ch-cross', visibility: 'hidden' });
    const dot = s('circle', { r: 5, class: 'ch-dot', visibility: 'hidden' });
    const hit = s('rect', { x: pad.l, y: 0, width: W - pad.l - pad.r, height: H, class: 'ch-hit', tabindex: 0 });
    svg.append(cross, dot, hit);
    const tip = tooltip(container);
    let active = -1;
    const show = (i) => {
      const p = points[i];
      if (!p) return;
      active = i;
      cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible');
      if (p.value == null) { dot.setAttribute('visibility', 'hidden'); showTip(tip, container, x(i), pad.t + 20, [['ch-tip-title', p.label], ['ch-tip-sub', 'sem saldo (antes do saldo inicial)']]); return; }
      dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(p.value)); dot.setAttribute('visibility', 'visible');
      dot.classList.toggle('ch-dot-neg', p.value < 0);
      showTip(tip, container, x(i), y(p.value), [['ch-tip-title', p.label], ['ch-tip-value', Money.format(p.value)], ...(p.tip || []).map((t) => ['ch-tip-sub', t])]);
    };
    const hide = () => { active = -1; tip.hidden = true; cross.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); };
    const indexAt = (ev) => {
      const r = svg.getBoundingClientRect();
      const px = ((ev.clientX - r.left) * W) / r.width;
      return Math.round(((px - pad.l) * (n - 1)) / (W - pad.l - pad.r || 1));
    };
    hit.addEventListener('pointermove', (ev) => show(Math.min(n - 1, Math.max(0, indexAt(ev)))));
    hit.addEventListener('pointerleave', hide);
    hit.addEventListener('blur', hide);
    hit.addEventListener('click', (ev) => opts.onPick && opts.onPick(Math.min(n - 1, Math.max(0, indexAt(ev)))));
    hit.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
        ev.preventDefault();
        show(Math.min(n - 1, Math.max(0, (active < 0 ? (opts.mark ?? 0) : active) + (ev.key === 'ArrowRight' ? 1 : -1))));
      } else if (ev.key === 'Enter' && active >= 0 && opts.onPick) opts.onPick(active);
    });
  }

  /**
   * items: [{ label, value (centavos), tip?: [linhas] }]
   * opts: { height, onPick(i), ariaLabel, highlight (índice) }
   */
  function bars(container, items, opts = {}) {
    watch(container, () => drawBars(container, items, opts));
  }

  function drawBars(container, items, opts) {
    const id = ++seq;
    const W = Math.max(container.clientWidth, 160);
    const H = opts.height || 200;
    const pad = { t: 14, r: 8, b: 26, l: 62 };
    container.querySelector('svg')?.remove();
    container.querySelector('.ch-empty')?.remove();
    if (!items.length) {
      const e = document.createElement('p');
      e.className = 'ch-empty';
      e.textContent = opts.empty || 'Sem dados para o gráfico.';
      container.append(e);
      return;
    }
    const vals = items.map((it) => it.value);
    const ticks = niceTicks(Math.min(0, ...vals), Math.max(0, ...vals) || 100);
    const min = ticks[0], max = ticks[ticks.length - 1];
    const y = (v) => pad.t + ((max - v) * (H - pad.t - pad.b)) / (max - min || 1);
    const slot = (W - pad.l - pad.r) / items.length;
    const bw = Math.max(4, Math.min(44, slot - 2 - slot * 0.3)); // 2px de respiro no mínimo entre barras
    const y0 = y(0), r = Math.min(4, bw / 2);

    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'ch', role: 'img', 'aria-label': opts.ariaLabel || 'Gráfico de barras' }, defs(id));
    for (const t of ticks) {
      svg.append(s('line', { x1: pad.l, x2: W - pad.r, y1: y(t), y2: y(t), class: t === 0 ? 'ch-zero' : 'ch-grid' }),
        s('text', { x: pad.l - 8, y: y(t) + 4, class: `ch-axis ${t === 0 ? 'ch-axis-zero' : ''}`, 'text-anchor': 'end' }, axisMoney(t)));
    }
    const tip = tooltip(container);
    items.forEach((it, i) => {
      const cx = pad.l + slot * i + slot / 2, x0 = cx - bw / 2, yv = y(it.value);
      const neg = it.value < 0;
      const h = Math.abs(yv - y0);
      // canto arredondado só na ponta do dado; a base fica reta, encostada no zero
      const d = h < r
        ? `M${x0},${y0}h${bw}V${yv}h${-bw}Z`
        : neg
          ? `M${x0},${y0}V${yv - r}Q${x0},${yv} ${x0 + r},${yv}H${x0 + bw - r}Q${x0 + bw},${yv} ${x0 + bw},${yv - r}V${y0}Z`
          : `M${x0},${y0}V${yv + r}Q${x0},${yv} ${x0 + r},${yv}H${x0 + bw - r}Q${x0 + bw},${yv} ${x0 + bw},${yv + r}V${y0}Z`;
      const g = s('g', { class: `ch-bar ${neg ? 'is-neg' : ''} ${opts.highlight === i ? 'is-hl' : ''}` },
        s('path', { d, fill: neg ? `url(#hatch-${id})` : null }),
        s('rect', { x: pad.l + slot * i, y: pad.t, width: slot, height: H - pad.t - pad.b, class: 'ch-bar-hit', tabindex: 0, 'aria-label': `${it.label}: ${Money.format(it.value)}` }),
        s('text', { x: cx, y: H - 6, class: 'ch-axis', 'text-anchor': 'middle' }, it.label));
      const show = () => {
        g.classList.add('is-hover');
        showTip(tip, container, cx, Math.min(yv, y0), [['ch-tip-title', it.title || it.label], ['ch-tip-value', Money.format(it.value)], ...(it.tip || []).map((t) => ['ch-tip-sub', t])]);
      };
      const hide = () => { g.classList.remove('is-hover'); tip.hidden = true; };
      const hitEl = g.querySelector('.ch-bar-hit');
      hitEl.addEventListener('pointerenter', show);
      hitEl.addEventListener('pointerleave', hide);
      hitEl.addEventListener('focus', show);
      hitEl.addEventListener('blur', hide);
      if (opts.onPick) hitEl.addEventListener('click', () => opts.onPick(i));
      svg.append(g);
    });
    container.prepend(svg);
  }

  return { line, bars, niceTicks };
})();
