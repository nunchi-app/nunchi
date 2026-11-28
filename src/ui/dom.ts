type Child = Node | string | false | null | undefined;
type Attrs = Record<string, string | boolean | undefined>;

/** Creates an element. Strings become text nodes, never HTML, so user and model text is always inert. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  setAttrs(el, attrs);
  el.append(...children.filter((c): c is Node | string => c !== false && c !== null && c !== undefined && c !== ''));
  return el;
}

export function setAttrs(el: Element, attrs: Attrs): void {
  Object.entries(attrs).forEach(([name, value]) => {
    if (value === undefined || value === false) el.removeAttribute(name);
    else el.setAttribute(name, value === true ? '' : value);
  });
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Settings icon: three sliders. Drawn inline so the page needs no image requests. */
export function slidersIcon(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  setAttrs(svg, { viewBox: '0 0 24 24', width: '22', height: '22', 'aria-hidden': 'true', focusable: 'false' });
  const shapes: [string, Attrs][] = [
    ['path', { d: 'M4 7h16M4 12h16M4 17h16' }],
    ['circle', { cx: '9', cy: '7', r: '2.25' }],
    ['circle', { cx: '15', cy: '12', r: '2.25' }],
    ['circle', { cx: '7', cy: '17', r: '2.25' }],
  ];
  shapes.forEach(([tag, attrs]) => {
    const shape = document.createElementNS(SVG_NS, tag);
    setAttrs(shape, attrs);
    svg.append(shape);
  });
  return svg;
}
