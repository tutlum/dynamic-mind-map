/**
 * MindMap Core — Display-only library
 * 
 * Renders mindmaps from JSON with fixed coordinates.
 * No force layout, no dragging — just clean SVG rendering.
 * 
 * Data shape:
 *   {
 *     nodeName: string,
 *     description?: string,
 *     color?: '#hex',        // omit → inherits parent's color, lightened
 *     x: number, y: number,  // required for display
 *     children?: [...]
 *   }
 * 
 * Options:
 *   {
 *     width, height,
 *     nodeStyle:      'brush' | 'box',
 *     connectorStyle: 'brush' | 'curve' | 'line' | 'custom',
 *     connectorImage: string,
 *     descriptionTarget: string,
 *     colors: { node: [palette], text, connector, selection }
 *   }
 * 
 * Public API:
 *   render()
 *   update()
 *   selectNode(id|name)
 *   clearSelection()
 */

(function (global) {
  'use strict';

  // ─── Defaults ──────────────────────────────────────────────────────────────
  const DEFAULTS = {
    nodeStyle:      'brush',
    connectorStyle: 'brush',
    connectorImage: null,
    descriptionTarget: null,
    colors: {
      node:       ['#c9785a','#5ba89e','#b07cc6','#5a95b3','#c9a94a','#7aaa5e'],
      text:       '#1a1a2e',
      connector:  '#b8b8c4',
      selection:  '#ff6b6b',
    },
  };

  // ─── Helpers ───────────────────────────────────────────────────────────────
  function merge(target, ...sources) {
    sources.forEach((src) => {
      if (!src) return;
      Object.keys(src).forEach((k) => {
        if (src[k] && typeof src[k] === 'object' && !Array.isArray(src[k])) {
          target[k] = merge(target[k] || {}, src[k]);
        } else {
          target[k] = src[k];
        }
      });
    });
    return target;
  }

  function uid() { return 'n' + Math.random().toString(36).slice(2, 10); }

  // ─── Color helpers ─────────────────────────────────────────────────────────
  function hexToRgb(hex) {
    let h = hex.replace('#', '');
    if (h.length === 3) h = h[0]+h[0]+h[1]+h[1]+h[2]+h[2];
    return [parseInt(h.slice(0,2),16), parseInt(h.slice(2,4),16), parseInt(h.slice(4,6),16)];
  }

  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r,g,b), min = Math.min(r,g,b);
    let h, s, l = (max + min) / 2;
    if (max === min) { h = s = 0; }
    else {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      switch (max) {
        case r: h = ((g - b) / d + (g < b ? 6 : 0)) / 6; break;
        case g: h = ((b - r) / d + 2) / 6; break;
        case b: h = ((r - g) / d + 4) / 6; break;
      }
    }
    return [h * 360, s * 100, l * 100];
  }

  function hslToHex(h, s, l) {
    h /= 360; s /= 100; l /= 100;
    let r, g, b;
    if (s === 0) { r = g = b = l; }
    else {
      const hue2rgb = (p, q, t) => {
        if (t < 0) t += 1; if (t > 1) t -= 1;
        if (t < 1/6) return p + (q - p) * 6 * t;
        if (t < 1/2) return q;
        if (t < 2/3) return p + (q - p) * (2/3 - t) * 6;
        return p;
      };
      const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
      const p = 2 * l - q;
      r = hue2rgb(p, q, h + 1/3);
      g = hue2rgb(p, q, h);
      b = hue2rgb(p, q, h - 1/3);
    }
    const toHex = (x) => Math.round(x * 255).toString(16).padStart(2, '0');
    return '#' + toHex(r) + toHex(g) + toHex(b);
  }

  function lightenHex(hex, amount) {
    const [r, g, b] = hexToRgb(hex);
    const [h, s, l] = rgbToHsl(r, g, b);
    return hslToHex(h, s, Math.min(l + amount, 92));
  }

  // ─── Brush-stroke node path ────────────────────────────────────────────────
  function brushPath(w, h) {
    const r = 12;
    const j = () => (Math.random() - 0.5) * 2.2;
    return [
      `M ${r+j()} ${j()}`,
      `L ${w-r+j()} ${j()}`,
      `Q ${w+j()} ${j()} ${w+j()} ${r+j()}`,
      `L ${w+j()} ${h-r+j()}`,
      `Q ${w+j()} ${h+j()} ${w-r+j()} ${h+j()}`,
      `L ${r+j()} ${h+j()}`,
      `Q ${j()} ${h+j()} ${j()} ${h-r+j()}`,
      `L ${j()} ${r+j()}`,
      `Q ${j()} ${j()} ${r+j()} ${j()}`,
      'Z',
    ].join(' ');
  }

  // ─── Brush-stroke connector path ───────────────────────────────────────────
  function brushConnectorPath(x1, y1, x2, y2) {
    const segments  = 10;
    const wobble    = 4.5;
    const halfWidth = 1.6;

    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.sqrt(dx*dx + dy*dy) || 1;
    const ux = dx / len, uy = dy / len;
    const px = -uy,      py = ux;

    const pts = [];
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const cx = x1 + ux * len * t;
      const cy = y1 + uy * len * t;
      const jitter = (t === 0 || t === 1) ? 0
        : (Math.random() - 0.5) * 2 * wobble * Math.sin(Math.PI * t);
      pts.push({ x: cx + px * jitter, y: cy + py * jitter });
    }

    const widths = pts.map((_, i) => {
      const t = i / segments;
      return halfWidth * Math.sin(Math.PI * t) * (0.7 + Math.random() * 0.6);
    });

    let d = 'M ';
    pts.forEach((p, i) => {
      const w = widths[i];
      const lx = p.x + px * w, ly = p.y + py * w;
      d += (i === 0 ? '' : ' L ') + lx.toFixed(2) + ' ' + ly.toFixed(2);
    });
    for (let i = pts.length - 1; i >= 0; i--) {
      const p = pts[i], w = widths[i];
      const rx = p.x - px * w, ry = p.y - py * w;
      d += ' L ' + rx.toFixed(2) + ' ' + ry.toFixed(2);
    }
    d += ' Z';
    return d;
  }

  // ─── Flatten tree ──────────────────────────────────────────────────────────
  function flatten(node, parent, depth, list) {
    const id = uid();
    const item = { id, data: node, parent: parent ? parent.id : null, depth, children: [] };
    if (parent) parent.children.push(id);
    list.push(item);
    if (node.children) {
      node.children.forEach((child) => flatten(child, item, depth + 1, list));
    }
    return list;
  }

  // ─── Resolve colors ────────────────────────────────────────────────────────
  function resolveColors(nodes, fallbackPalette) {
    const map = {};
    nodes.forEach((n) => (map[n.id] = n));

    nodes.forEach((n) => {
      if (n.data.color) {
        n.color = n.data.color;
      } else if (n.parent && map[n.parent] && map[n.parent].color) {
        n.color = lightenHex(map[n.parent].color, 17);
      } else {
        n.color = fallbackPalette[0];
      }
    });
  }

  // ─── MindMapCore class ─────────────────────────────────────────────────────
  class MindMapCore {
    constructor(selector, data, options) {
      this.container = typeof selector === 'string' ? document.querySelector(selector) : selector;
      if (!this.container) throw new Error('MindMapCore: container not found');
      this.data    = data;
      this.opts    = merge({}, DEFAULTS, options);
      this.nodes   = [];
      this.nodeMap = {};
      this.selected = null;
      this.svg     = null;
    }

    // ── Public API ───────────────────────────────────────────────────────────
    render() {
      this._prepare();
      this._createSVG();
      this._draw();
      this._bindEvents();
      return this;
    }

    update() {
      // Recalculate container width, refit, resize SVG height to match content.
      // Node positions (raw data coords) never change — only the viewport transform.
      this.w = this.container.getBoundingClientRect().width || 800;
      const fit = this._computeFit(this.w);

      this.svg.setAttribute('width',  this.w);
      this.svg.setAttribute('height', fit.svgHeight);
      this.container.style.height = fit.svgHeight + 'px';

      const vp = this.svg.querySelector('#mm-viewport');
      if (vp) vp.setAttribute('transform', `translate(${fit.tx}, ${fit.ty}) scale(${fit.scale})`);
    }

    // ── Fit calculation ───────────────────────────────────────────────────────
    // Returns { scale, tx, ty, svgHeight } so the entire node set fits the
    // available container width with a small padding, and the SVG height is
    // exactly the scaled content height (plus the same padding).
    _computeFit(containerWidth) {
      const pad = 24; // px padding on each side

      // bounding box of all nodes in raw (data) coordinates
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      this.nodes.forEach((n) => {
        minX = Math.min(minX, n.x);
        minY = Math.min(minY, n.y);
        maxX = Math.max(maxX, n.x + n.w);
        maxY = Math.max(maxY, n.y + n.h);
      });

      const rawW = maxX - minX;
      const rawH = maxY - minY;

      // scale to fit width (never upscale beyond 1:1)
      const scale = Math.min(1, (containerWidth - pad * 2) / rawW);

      // center horizontally; top-align with padding
      const tx = pad + (containerWidth - pad * 2 - rawW * scale) / 2 - minX * scale;
      const ty = pad - minY * scale;

      const svgHeight = Math.round(rawH * scale + pad * 2);

      return { scale, tx, ty, svgHeight };
    }

    selectNode(identifier) {
      const node = this.nodes.find((n) => n.id === identifier || n.data.nodeName === identifier);
      if (node) this._select(node);
    }

    clearSelection() {
      this.selected = null;
      this._updateDescriptionPanel(null);
      if (this.svg) this.svg.querySelectorAll('.mm-node-group').forEach((g) => g.classList.remove('mm-selected'));
    }

    // ── Internal ─────────────────────────────────────────────────────────────
    _prepare() {
      this.w = this.opts.width || this.container.getBoundingClientRect().width || 800;
      // height is NOT read from the container — it will be derived from the content

      // flatten tree
      this.nodes = [];
      flatten(this.data, null, 0, this.nodes);

      // sizes
      this.nodes.forEach((n) => {
        const isRoot = !n.parent;
        n.w = isRoot ? 160 : 130;
        n.h = isRoot ? 56  : 42;
      });

      // resolve colors
      resolveColors(this.nodes, this.opts.colors.node);

      // read positions from data (x, y)
      this.nodes.forEach((n, i) => {
        if (typeof n.data.x === 'number' && typeof n.data.y === 'number') {
          n.x = n.data.x;
          n.y = n.data.y;
        } else {
          // fallback: radial layout if coords missing
          const angle = (i / this.nodes.length) * Math.PI * 2;
          const dist  = 100 + n.depth * 60;
          n.x = (this.w / 2) + Math.cos(angle) * dist;
          n.y = 300            + Math.sin(angle) * dist;
        }
      });

      // index
      this.nodeMap = {};
      this.nodes.forEach((n) => (this.nodeMap[n.id] = n));
    }

    _createSVG() {
      if (this.svg) this.svg.remove();
      const ns  = 'http://www.w3.org/2000/svg';
      const fit = this._computeFit(this.w);

      this.svg = document.createElementNS(ns, 'svg');
      this.svg.setAttribute('width',  this.w);
      this.svg.setAttribute('height', fit.svgHeight);
      this.svg.setAttribute('class',  'mindmap-svg');
      this.svg.style.display = 'block';

      // let the container grow to the content height
      this.container.style.height = fit.svgHeight + 'px';

      const defs = document.createElementNS(ns, 'defs');
      defs.innerHTML = `
        <filter id="mm-brush-filter" x="-8%" y="-8%" width="116%" height="116%">
          <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="4" seed="3" result="noise"/>
          <feDisplacementMap in="SourceGraphic" in2="noise" scale="2" xChannelSelector="R" yChannelSelector="G"/>
        </filter>
        <filter id="mm-conn-brush" x="-10%" y="-10%" width="120%" height="120%">
          <feTurbulence type="fractalNoise" baseFrequency="0.05" numOctaves="3" seed="7" result="noise"/>
          <feDisplacementMap in="SourceGraphic" in2="noise" scale="1.4" xChannelSelector="R" yChannelSelector="G"/>
        </filter>
        <filter id="mm-shadow">
          <feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#00000022"/>
        </filter>
      `;

      if (this.opts.connectorStyle === 'custom' && this.opts.connectorImage) {
        defs.innerHTML += `
          <pattern id="mm-conn-pattern" patternUnits="userSpaceOnUse" width="20" height="20">
            <image href="${this.opts.connectorImage}" width="20" height="20"/>
          </pattern>`;
      }

      this.svg.appendChild(defs);

      // Single viewport group — all drawing goes inside here.
      // Scaling and translating this one group is all update() needs to do.
      const vp = document.createElementNS(ns, 'g');
      vp.setAttribute('id', 'mm-viewport');
      vp.setAttribute('transform', `translate(${fit.tx}, ${fit.ty}) scale(${fit.scale})`);
      this.svg.appendChild(vp);

      this.container.appendChild(this.svg);
    }

    _draw() {
      const ns  = 'http://www.w3.org/2000/svg';
      const vp  = this.svg.querySelector('#mm-viewport');

      // clear only the viewport contents (defs stay untouched)
      while (vp.firstChild) vp.removeChild(vp.firstChild);

      // connectors
      const cg = document.createElementNS(ns, 'g');
      cg.setAttribute('class', 'mm-connectors');
      this.nodes.forEach((n) => {
        if (!n.parent) return;
        cg.appendChild(this._makeConnector(this.nodeMap[n.parent], n));
      });
      vp.appendChild(cg);

      // nodes
      const ng = document.createElementNS(ns, 'g');
      ng.setAttribute('class', 'mm-nodes');
      this.nodes.forEach((n) => ng.appendChild(this._makeNode(n)));
      vp.appendChild(ng);
    }

    _makeConnector(pNode, cNode) {
      const ns = 'http://www.w3.org/2000/svg';
      const x1 = pNode.x + pNode.w / 2, y1 = pNode.y + pNode.h / 2;
      const x2 = cNode.x + cNode.w / 2, y2 = cNode.y + cNode.h / 2;
      const color = lightenHex(cNode.color, -30);

      if (this.opts.connectorStyle === 'brush') {
        const path = document.createElementNS(ns, 'path');
        path.setAttribute('d',      brushConnectorPath(x1, y1, x2, y2));
        path.setAttribute('fill',   color);
        path.setAttribute('opacity','0.55');
        path.setAttribute('filter', 'url(#mm-conn-brush)');
        path.setAttribute('class',  'mm-connector');
        return path;
      }

      if (this.opts.connectorStyle === 'line') {
        const line = document.createElementNS(ns, 'line');
        line.setAttribute('x1', x1); line.setAttribute('y1', y1);
        line.setAttribute('x2', x2); line.setAttribute('y2', y2);
        line.setAttribute('stroke',      color);
        line.setAttribute('stroke-width','2');
        line.setAttribute('stroke-linecap','round');
        line.setAttribute('class',       'mm-connector');
        return line;
      }

      if (this.opts.connectorStyle === 'custom' && this.opts.connectorImage) {
        const line = document.createElementNS(ns, 'line');
        line.setAttribute('x1', x1); line.setAttribute('y1', y1);
        line.setAttribute('x2', x2); line.setAttribute('y2', y2);
        line.setAttribute('stroke',      'url(#mm-conn-pattern)');
        line.setAttribute('stroke-width','6');
        line.setAttribute('class',       'mm-connector');
        return line;
      }

      // curve
      const path = document.createElementNS(ns, 'path');
      const cx   = (x1 + x2) / 2;
      path.setAttribute('d',            `M ${x1} ${y1} Q ${cx} ${y1} ${x2} ${y2}`);
      path.setAttribute('fill',         'none');
      path.setAttribute('stroke',       color);
      path.setAttribute('stroke-width','2');
      path.setAttribute('stroke-linecap','round');
      path.setAttribute('class',        'mm-connector');
      return path;
    }

    _makeNode(n) {
      const ns    = 'http://www.w3.org/2000/svg';
      const g     = document.createElementNS(ns, 'g');
      const isRoot = !n.parent;
      const color  = n.color;

      g.setAttribute('class',     'mm-node-group');
      g.setAttribute('data-id',   n.id);
      g.setAttribute('transform', `translate(${n.x}, ${n.y})`);

      // shape
      if (this.opts.nodeStyle === 'brush') {
        const shape = document.createElementNS(ns, 'path');
        shape.setAttribute('d',      brushPath(n.w, n.h));
        shape.setAttribute('fill',   color);
        shape.setAttribute('filter', isRoot ? 'url(#mm-brush-filter) url(#mm-shadow)' : 'url(#mm-brush-filter)');
        shape.setAttribute('class',  'mm-node-shape');
        shape.setAttribute('stroke', lightenHex(color, -30));
        if (isRoot) { shape.setAttribute('stroke-width', '2.5'); } else {shape.setAttribute('stroke-width', '1.5');}
        g.appendChild(shape);
      } else {
        const rect = document.createElementNS(ns, 'rect');
        rect.setAttribute('width',  n.w);
        rect.setAttribute('height', n.h);
        rect.setAttribute('rx',     isRoot ? 14 : 10);
        rect.setAttribute('fill',   color);
        rect.setAttribute('filter', 'url(#mm-shadow)');
        rect.setAttribute('class',  'mm-node-shape');
        if (isRoot) { rect.setAttribute('stroke', '#fff'); rect.setAttribute('stroke-width', '2.5'); }
        g.appendChild(rect);
      }

      // label
      const text = document.createElementNS(ns, 'text');
      text.setAttribute('x',                n.w / 2);
      text.setAttribute('y',                n.h / 2);
      text.setAttribute('text-anchor',      'middle');
      text.setAttribute('dominant-baseline','central');
      text.setAttribute('fill',             this.opts.colors.text);
      text.setAttribute('font-size',        isRoot ? '14' : '12');
      text.setAttribute('font-weight',      isRoot ? '700' : '600');
      text.setAttribute('font-family',      "'Segoe UI', system-ui, sans-serif");
      text.setAttribute('pointer-events',   'none');
      text.setAttribute('class',            'mm-node-label');
      text.textContent = n.data.nodeName;
      g.appendChild(text);

      // description dot
      if (n.data.description) {
        const dot = document.createElementNS(ns, 'circle');
        dot.setAttribute('cx',   n.w - 8);
        dot.setAttribute('cy',   8);
        dot.setAttribute('r',    4);
        dot.setAttribute('fill', '#ff6b6b');
        dot.setAttribute('class','mm-desc-dot');
        g.appendChild(dot);
      }

      // hit area
      const hit = document.createElementNS(ns, 'rect');
      hit.setAttribute('width',  n.w);
      hit.setAttribute('height', n.h);
      hit.setAttribute('fill',   'transparent');
      hit.setAttribute('class',  'mm-hit');
      g.appendChild(hit);

      g.style.cursor = 'pointer';
      return g;
    }

    _bindEvents() {
      this.svg.addEventListener('click', (e) => {
        const g = e.target.closest('.mm-node-group');
        if (!g) { this.clearSelection(); return; }
        const node = this.nodeMap[g.getAttribute('data-id')];
        if (node) this._select(node);
      });
    }

    _select(node) {
      if (this.svg) {
        this.svg.querySelectorAll('.mm-node-group').forEach((g) => g.classList.remove('mm-selected'));
        const t = this.svg.querySelector(`[data-id="${node.id}"]`);
        if (t) t.classList.add('mm-selected');
      }
      this.selected = node;
      this._updateDescriptionPanel(node);
    }

    _updateDescriptionPanel(node) {
      const panel = this.opts.descriptionTarget ? document.querySelector(this.opts.descriptionTarget) : null;
      if (!panel) return;

      if (!node) {
        panel.classList.add('mm-panel-empty');
        panel.innerHTML = '<p class="mm-panel-placeholder">Click a node to see its description</p>';
        return;
      }

      panel.classList.remove('mm-panel-empty');
      panel.innerHTML = `
        <div class="mm-panel-header" style="border-left-color:${node.color}">
          <h3 class="mm-panel-title">${node.data.nodeName}</h3>
        </div>
        <p class="mm-panel-body">${node.data.description || '<em>No description available.</em>'}</p>`;
    }
  }

  // ─── Export ────────────────────────────────────────────────────────────────
  if (typeof window !== 'undefined')              window.MindMapCore = MindMapCore;
  if (typeof module !== 'undefined' && module.exports) module.exports = MindMapCore;

})(typeof window !== 'undefined' ? window : global);