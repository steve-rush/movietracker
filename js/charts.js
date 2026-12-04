/* Small dependency-free chart builders. All labels go in via textContent. */
(function (root) {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    setAttrs(node, attrs);
    append(node, children);
    return node;
  }

  function svg(tag, attrs, children) {
    const node = document.createElementNS(SVG_NS, tag);
    setAttrs(node, attrs);
    append(node, children);
    return node;
  }

  function setAttrs(node, attrs) {
    if (!attrs) return;
    Object.keys(attrs).forEach(k => {
      const v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'text') node.textContent = v;
      else if (k === 'class') node.setAttribute('class', v);
      else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : v);
    });
  }

  function append(node, children) {
    if (children === null || children === undefined) return;
    (Array.isArray(children) ? children : [children]).forEach(c => {
      if (c === null || c === undefined || c === false) return;
      node.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
    });
  }

  /* Horizontal bars: one series, value labels at the end of each bar. */
  function hbars(items, opts) {
    opts = opts || {};
    const max = Math.max(1, ...items.map(i => i.count));
    const total = opts.total || items.reduce((t, i) => t + i.count, 0);
    return el('div', { class: 'hbars', role: 'list' }, items.map(i => {
      const pct = total ? Math.round((i.count / total) * 100) : 0;
      const tip = i.label + ': ' + i.count + (opts.percent ? ' (' + pct + '%)' : '');
      return el('div', { class: 'hbar', role: 'listitem', tabindex: '0', 'data-tip': tip }, [
        el('span', { class: 'hbar-label', text: i.label }),
        el('span', { class: 'hbar-track' }, el('span', {
          class: 'hbar-fill', style: 'width:' + Math.max(1.5, (i.count / max) * 100) + '%'
        })),
        el('span', { class: 'hbar-value', text: opts.percent ? i.count + ' · ' + pct + '%' : String(i.count) })
      ]);
    }));
  }

  /* Vertical columns as SVG. items: [{label, count, note?}] */
  function columns(items, opts) {
    opts = opts || {};
    const W = opts.width || 640, H = opts.height || 220, padT = 22, padB = 26, padX = 4;
    const n = items.length || 1;
    const slot = (W - padX * 2) / n;
    const barW = Math.max(6, Math.min(48, slot - 2 - slot * 0.25));
    const max = Math.max(1, ...items.map(i => i.count));
    const plotH = H - padT - padB;

    const root = svg('svg', {
      class: 'columns', viewBox: '0 0 ' + W + ' ' + H, role: 'img',
      'aria-label': opts.label || 'Column chart', preserveAspectRatio: 'xMidYMid meet'
    });
    // Recessive grid at quarter steps.
    [0.25, 0.5, 0.75, 1].forEach(f => {
      const y = padT + plotH * (1 - f);
      root.appendChild(svg('line', { class: 'grid', x1: padX, x2: W - padX, y1: y, y2: y }));
    });
    root.appendChild(svg('line', { class: 'baseline', x1: padX, x2: W - padX, y1: padT + plotH, y2: padT + plotH }));

    items.forEach((it, idx) => {
      const cx = padX + slot * idx + slot / 2;
      const h = it.count ? Math.max(3, (it.count / max) * plotH) : 0;
      const y = padT + plotH - h;
      const r = Math.min(4, barW / 2, h);
      const g = svg('g', { class: 'col' + (it.highlight ? ' highlight' : '') + (it.muted ? ' muted' : ''), tabindex: '0',
        'data-tip': it.label + ': ' + it.count + (it.note ? ' (' + it.note + ')' : '') });
      // Hit area spans the whole slot, taller than the mark.
      g.appendChild(svg('rect', { class: 'hit', x: cx - slot / 2, y: padT - 20, width: slot, height: plotH + 20 }));
      if (h > 0) {
        // Rounded top, square base anchored to the baseline.
        const x0 = cx - barW / 2, x1 = cx + barW / 2, yb = padT + plotH;
        g.appendChild(svg('path', {
          class: 'bar',
          d: 'M' + x0 + ',' + yb + 'V' + (y + r) + 'Q' + x0 + ',' + y + ' ' + (x0 + r) + ',' + y +
            'H' + (x1 - r) + 'Q' + x1 + ',' + y + ' ' + x1 + ',' + (y + r) + 'V' + yb + 'Z'
        }));
      }
      if (opts.values !== false && it.count) {
        g.appendChild(svg('text', { class: 'val', x: cx, y: y - 6, 'text-anchor': 'middle', text: String(it.count) }));
      }
      g.appendChild(svg('text', { class: 'tick', x: cx, y: H - 8, 'text-anchor': 'middle', text: it.short || it.label }));
      root.appendChild(g);
    });
    return root;
  }

  /* Year x month heatmap. rows: [{year, months:[12 counts]}] */
  function heatmap(rows, monthNames, opts) {
    opts = opts || {};
    const max = Math.max(1, ...rows.flatMap(r => r.months));
    const steps = 6;
    const table = el('table', { class: 'heatmap' });
    table.appendChild(el('thead', null, el('tr', null,
      [el('th', { scope: 'col' }, el('span', { class: 'sr-only', text: 'Year' }))]
        .concat(monthNames.map(m => el('th', { scope: 'col', text: m.slice(0, 3) })))
        .concat([el('th', { scope: 'col', text: 'Total' })])
    )));
    const body = el('tbody');
    rows.forEach(r => {
      const tr = el('tr', { class: opts.selected === r.year ? 'selected' : null });
      tr.appendChild(el('th', { scope: 'row', text: r.year }));
      r.months.forEach((c, i) => {
        const step = c === 0 ? 0 : Math.max(1, Math.ceil((c / max) * steps));
        // Tooltip: the count, then the films seen that month, one per line.
        const names = (r.titles && r.titles[i]) || [];
        const shown = names.length > 12 ? names.slice(0, 11).concat(['and ' + (names.length - 11) + ' more']) : names;
        tr.appendChild(el('td', {
          class: 'heat h' + step, tabindex: '0',
          'data-tip': [monthNames[i] + ' ' + r.year + ': ' + c + (c === 1 ? ' film' : ' films')].concat(shown).join('\n')
        }, c ? String(c) : ''));
      });
      tr.appendChild(el('td', { class: 'heat-total', text: String(r.months.reduce((a, b) => a + b, 0)) }));
      body.appendChild(tr);
    });
    table.appendChild(body);
    const legend = el('div', { class: 'heat-legend', 'aria-hidden': 'true' },
      [el('span', { text: 'Fewer' })]
        .concat(Array.from({ length: steps + 1 }, (_, i) => el('span', { class: 'heat swatch h' + i })))
        .concat([el('span', { text: 'More' })]));
    return el('div', { class: 'heatmap-wrap' }, [el('div', { class: 'scroll-x' }, table), legend]);
  }

  /* Shared hover/focus tooltip for any element with data-tip. */
  function bindTooltips(container, tooltip) {
    function show(target, x, y) {
      // The first line is the heading; any further lines (film names) are listed under it.
      const lines = target.getAttribute('data-tip').split('\n');
      tooltip.textContent = '';
      tooltip.appendChild(el('span', { class: 'tip-head', text: lines[0] }));
      if (lines.length > 1) tooltip.appendChild(el('ul', { class: 'tip-list' }, lines.slice(1).map(t => el('li', { text: t }))));
      tooltip.hidden = false;
      const r = tooltip.getBoundingClientRect();
      let left = x + 14, top = y - r.height - 10;
      if (left + r.width > window.innerWidth - 8) left = x - r.width - 14;
      if (top < 8) top = y + 18;
      tooltip.style.left = left + 'px';
      tooltip.style.top = top + 'px';
    }
    container.addEventListener('pointermove', e => {
      const t = e.target.closest && e.target.closest('[data-tip]');
      if (t && container.contains(t)) show(t, e.clientX, e.clientY);
      else tooltip.hidden = true;
    });
    container.addEventListener('pointerleave', () => { tooltip.hidden = true; });
    container.addEventListener('focusin', e => {
      const t = e.target.closest && e.target.closest('[data-tip]');
      if (!t) return;
      const r = t.getBoundingClientRect();
      show(t, r.left + r.width / 2, r.top);
    });
    container.addEventListener('focusout', () => { tooltip.hidden = true; });
  }

  root.Charts = { el, svg, hbars, columns, heatmap, bindTooltips };
})(this);
