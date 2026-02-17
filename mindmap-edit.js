/**
 * MindMap Edit Extension
 * 
 * Extends MindMapCore with editing capabilities:
 * - Force-directed layout
 * - Drag-and-drop node positioning
 * - JSON export with coordinates
 * 
 * Requires: mindmap-core.js (must be loaded first)
 * 
 * Usage:
 *   <script src="mindmap-core.js"></script>
 *   <script src="mindmap-edit.js"></script>
 *   <script>
 *     const map = new MindMapEdit('#container', data, options);
 *     map.render();
 *     const exported = map.exportJSON();
 *   </script>
 */

(function (global) {
  'use strict';

  if (!global.MindMapCore) {
    throw new Error('MindMapEdit requires MindMapCore to be loaded first.');
  }

  // ─── Force layout defaults ─────────────────────────────────────────────────
  const FORCE_DEFAULTS = {
    repulsion:  2200,
    xScale:     1.9,
    attraction: 0.05,
    damping:    0.86,
    iterations: 130,
  };

  // ─── Seed positions ────────────────────────────────────────────────────────
  function seedPositions(nodes, cx, cy) {
    nodes.forEach((n) => {
      if (!n.parent) { n.x = cx; n.y = cy; }
      else {
        const angle = Math.random() * Math.PI * 2;
        const dist  = 100 + n.depth * 80 + Math.random() * 70;
        n.x = cx + Math.cos(angle) * dist;
        n.y = cy + Math.sin(angle) * dist;
      }
      n.vx = 0; n.vy = 0;
    });
  }

  // ─── Force layout solver ───────────────────────────────────────────────────
  function runForceLayout(nodes, opts, bounds) {
    const { repulsion, xScale, attraction, damping, iterations } = opts;
    const nodeMap = {};
    nodes.forEach((n) => (nodeMap[n.id] = n));

    for (let iter = 0; iter < iterations; iter++) {

      // repulsion: every pair, AABB-aware
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i], b = nodes[j];

          const acx = a.x + a.w / 2,  acy = a.y + a.h / 2;
          const bcx = b.x + b.w / 2,  bcy = b.y + b.h / 2;
          const dx  = acx - bcx,       dy  = acy - bcy;

          const sepX = (a.w + b.w) / 2 + 24;
          const sepY = (a.h + b.h) / 2 + 18;

          const adx = Math.abs(dx), ady = Math.abs(dy);

          if (adx < sepX && ady < sepY) {
            const dist = Math.sqrt(dx*dx + dy*dy) || 1;
            const baseForce = 10*repulsion / (dist * dist + 60);

            const fx = (dx / dist) * baseForce * xScale;
            const fy = (dy / dist) * baseForce;

            a.vx += fx;  a.vy += fy;
            b.vx -= fx;  b.vy -= fy;
          }
        }
      }

      // attraction: parent↔child edges
      nodes.forEach((n) => {
        if (n.parent && nodeMap[n.parent]) {
          const p   = nodeMap[n.parent];
          const dx  = p.x - n.x, dy = p.y - n.y;
          const fx  = dx * attraction;
          const fy  = dy * attraction;
          n.vx += fx;  n.vy += fy;
          p.vx -= fx;  p.vy -= fy;
        }
      });

      // integrate + damp + pin root
      nodes.forEach((n) => {
        if (!n.parent) { n.vx = 0; n.vy = 0; return; }
        n.vx *= damping;
        n.vy *= damping;
        n.x  += n.vx;
        n.y  += n.vy;
      });
    }

    // clamp to bounds
    const pad = 70;
    nodes.forEach((n) => {
      n.x = Math.max(pad, Math.min(bounds.w - n.w - pad, n.x));
      n.y = Math.max(pad, Math.min(bounds.h - n.h - pad, n.y));
    });
  }

  // ─── MindMapEdit class (extends MindMapCore) ───────────────────────────────
  class MindMapEdit extends global.MindMapCore {
    constructor(selector, data, options) {
      // merge force config into options
      const opts = Object.assign({}, options);
      opts.force = Object.assign({}, FORCE_DEFAULTS, options?.force || {});
      
      super(selector, data, opts);
      this._dragNode = null;
      this._dragOffsetX = 0;
      this._dragOffsetY = 0;
      this._wasDrag = false;
    }

    // ── Override _prepare to add force layout ─────────────────────────────────
    _prepare() {
      const rect = this.container.getBoundingClientRect();
      this.w = this.opts.width  || rect.width  || 800;
      this.h = this.opts.height || rect.height || 600;

      // flatten tree
      this.nodes = [];
      this._flatten(this.data, null, 0, this.nodes);

      // sizes
      this.nodes.forEach((n) => {
        const isRoot = !n.parent;
        n.w = isRoot ? 160 : 130;
        n.h = isRoot ? 56  : 42;
      });

      // resolve colors
      this._resolveColors(this.nodes, this.opts.colors.node);

      // check if data already has positions (resume editing)
      const hasPositions = this.nodes.every((n) =>
        typeof n.data.x === 'number' && typeof n.data.y === 'number'
      );

      if (hasPositions) {
        // restore from data
        this.nodes.forEach((n) => {
          n.x  = n.data.x;
          n.y  = n.data.y;
          n.vx = 0;
          n.vy = 0;
        });
      } else {
        // fresh layout
        seedPositions(this.nodes, this.w / 2, this.h / 2);
        runForceLayout(this.nodes, this.opts.force, { w: this.w, h: this.h });
      }

      // index
      this.nodeMap = {};
      this.nodes.forEach((n) => (this.nodeMap[n.id] = n));
    }

    // ── Override update to re-run force layout ────────────────────────────────
    update() {
      const rect = this.container.getBoundingClientRect();
      this.w = rect.width  || 800;
      this.h = rect.height || 600;
      this.svg.setAttribute('width',  this.w);
      this.svg.setAttribute('height', this.h);

      const root = this.nodes.find((n) => !n.parent);
      if (root) { root.x = this.w / 2; root.y = this.h / 2; }

      runForceLayout(this.nodes, this.opts.force, { w: this.w, h: this.h });
      this._draw();
    }

    // ── Override _bindEvents to add drag ──────────────────────────────────────
    _bindEvents() {
      // selection (from core)
      this.svg.addEventListener('click', (e) => {
        if (this._wasDrag) { this._wasDrag = false; return; }
        const g = e.target.closest('.mm-node-group');
        if (!g) { this.clearSelection(); return; }
        const node = this.nodeMap[g.getAttribute('data-id')];
        if (node) this._select(node);
      });

      // drag handlers
      const onMouseDown = (e) => {
        const g = e.target.closest('.mm-node-group');
        if (!g) return;
        this._dragNode = this.nodeMap[g.getAttribute('data-id')];
        if (!this._dragNode) return;

        const pt = this._getSVGPoint(e.clientX, e.clientY);
        this._dragOffsetX = pt.x - this._dragNode.x;
        this._dragOffsetY = pt.y - this._dragNode.y;

        this._wasDrag = false;
        e.preventDefault();
      };

      const onMouseMove = (e) => {
        if (!this._dragNode) return;
        this._wasDrag = true;

        const pt = this._getSVGPoint(e.clientX, e.clientY);
        this._dragNode.x = pt.x - this._dragOffsetX;
        this._dragNode.y = pt.y - this._dragOffsetY;

        const pad = 10;
        this._dragNode.x = Math.max(pad, Math.min(this.w - this._dragNode.w - pad, this._dragNode.x));
        this._dragNode.y = Math.max(pad, Math.min(this.h - this._dragNode.h - pad, this._dragNode.y));

        this._draw();
        e.preventDefault();
      };

      const onMouseUp = () => {
        this._dragNode = null;
      };

      this.svg.addEventListener('mousedown', onMouseDown);
      this.svg.addEventListener('mousemove', onMouseMove);
      this.svg.addEventListener('mouseup',   onMouseUp);
      this.svg.addEventListener('mouseleave',onMouseUp);
    }

    // ── Export JSON with coordinates ───────────────────────────────────────────
    exportJSON() {
      const clone = JSON.parse(JSON.stringify(this.data));

      const queue = [{ data: clone, node: this.nodes.find((n) => !n.parent) }];
      while (queue.length) {
        const { data, node } = queue.shift();
        if (!node) continue;

        data.x = Math.round(node.x);
        data.y = Math.round(node.y);

        if (data.children && node.children) {
          data.children.forEach((childData, i) => {
            const childNode = this.nodeMap[node.children[i]];
            if (childNode) queue.push({ data: childData, node: childNode });
          });
        }
      }

      return clone;
    }

    // ── Helper: SVG point transform ────────────────────────────────────────────
    _getSVGPoint(clientX, clientY) {
      const pt = this.svg.createSVGPoint();
      pt.x = clientX;
      pt.y = clientY;
      return pt.matrixTransform(this.svg.getScreenCTM().inverse());
    }

    // ── Re-expose internal helpers for override ───────────────────────────────
    _flatten(node, parent, depth, list) {
      const uid = () => 'n' + Math.random().toString(36).slice(2, 10);
      const id = uid();
      const item = { id, data: node, parent: parent ? parent.id : null, depth, children: [] };
      if (parent) parent.children.push(id);
      list.push(item);
      if (node.children) {
        node.children.forEach((child) => this._flatten(child, item, depth + 1, list));
      }
      return list;
    }

    _resolveColors(nodes, fallbackPalette) {
      const hexToRgb = (hex) => {
        let h = hex.replace('#', '');
        if (h.length === 3) h = h[0]+h[0]+h[1]+h[1]+h[2]+h[2];
        return [parseInt(h.slice(0,2),16), parseInt(h.slice(2,4),16), parseInt(h.slice(4,6),16)];
      };

      const rgbToHsl = (r, g, b) => {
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
      };

      const hslToHex = (h, s, l) => {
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
      };

      const lightenHex = (hex, amount) => {
        const [r, g, b] = hexToRgb(hex);
        const [h, s, l] = rgbToHsl(r, g, b);
        return hslToHex(h, s, Math.min(l + amount, 92));
      };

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
  }

  // ─── Export ────────────────────────────────────────────────────────────────
  if (typeof window !== 'undefined')              window.MindMapEdit = MindMapEdit;
  if (typeof module !== 'undefined' && module.exports) module.exports = MindMapEdit;

})(typeof window !== 'undefined' ? window : global);
